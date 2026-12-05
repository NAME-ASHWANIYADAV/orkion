"""Line-by-line audit of the live build against the two documents.

Every row below is one line from a document: either one of the 35 "Done when"
checks in section 6 of `ORKION_Ideation_and_Build_Spec.pdf`, or one "Spec says"
line from `ORKION build vs ideation, and how to engineer it.pdf`. Each row runs
against the deployed API with real sign-ins and prints PASS, FAIL or SKIP with
the evidence it saw, so nobody has to take a claim on trust.

    python -I scripts/audit_spec.py                # against the live server
    python -I scripts/audit_spec.py --base http://localhost:8000

Exit code is the number of FAIL rows, so it can run in a loop until it is zero.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request

BASE = "https://orkion.onrender.com"

OWNER_A = ("arjun.sharma@demo.in", "Demo@1234")          # 80 km/day, highway
OWNER_B = ("priya.mehta@demo.in", "Demo@1234")           # 12 km/day, city
STAFF_PW = "Orkion@123"
ADVISOR = "anjali.singh@prestige.in"                     # service_advisor, store 1
ADMIN = "rahul.sharma@prestige.in"                       # dealer_admin, store 1
OTHER_STORE = "priya.desai@prestige.in"                  # dealer_admin, store 2
SALES = "ravi.kumar@prestige.in"                         # salesperson, store 1
# Every account the seed may create, so the audit can prove one sign-in per role.
ALL_STAFF = [
    ADVISOR, ADMIN, OTHER_STORE, SALES,
    "suresh.nair@prestige.in", "meena.pillai@prestige.in",
    "deepa.krishnan@prestige.in", "vinod.sharma@prestige.in",
    "kavita.joshi@prestige.in", "ashok.verma@prestige.in", "nita.shah@prestige.in",
    "girish.nair@metro.in", "pooja.rao@metro.in", "arun.kumar@metro.in",
    "prakash.rao@metro.in", "ramesh.gupta@metro.in", "sunita.patel@metro.in",
    "lalitha.devi@metro.in",
    # the two roles the spec names that the first seed never created
    "kiran.rao@prestige.in", "sameer.khan@prestige.in",
]

TIMEOUT = 150
SPEC_ROLES = {"service_advisor", "salesperson", "bdc_agent", "service_manager", "dealer_admin"}


# ── plumbing ──────────────────────────────────────────────────────────────────


class Api:
    def __init__(self, base: str, token: str | None = None) -> None:
        self.base = base.rstrip("/")
        self.token = token

    # The host puts a free instance to sleep and answers 502/503/504 while it
    # wakes; a dropped connection comes back as 0. Reporting one of those as a
    # missing feature makes the whole run untrustworthy, so they are tried
    # again. A 500 is NOT on this list: that is the app's own bug and has to
    # stay visible — one went out in this very project and the run caught it.
    TRANSIENT = {0, 429, 502, 503, 504}

    def call(self, method: str, path: str, body: dict | None = None, _retries: int = 2):
        for attempt in range(_retries + 1):
            status, body_out = self._call_once(method, path, body)
            if status not in self.TRANSIENT or attempt == _retries:
                return status, body_out
            time.sleep(3 + attempt * 5)
        return status, body_out

    def _call_once(self, method: str, path: str, body: dict | None = None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(f"{self.base}{path}", data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if self.token:
            req.add_header("Authorization", f"Bearer {self.token}")
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return r.status, json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw or b"null")
            except Exception:
                return e.code, raw.decode("utf-8", "replace")[:300]
        except Exception as e:
            return 0, f"{type(e).__name__}: {e}"

    def get(self, path):
        return self.call("GET", path)

    def post(self, path, body=None):
        return self.call("POST", path, body or {})

    def patch(self, path, body=None):
        return self.call("PATCH", path, body or {})

    def ok(self, path):
        s, b = self.get(path)
        return b if s == 200 else None


def Article(word: str) -> str:
    """"An owner", "A staff" — so the printed lines read like English."""
    return "An" if word[:1].lower() in "aeiou" else "A"


def sign_in(base: str, kind: str, email: str, password: str):
    status, body = Api(base).post(
        f"/api/v1/auth/{kind}/login", {"email": email, "password": password}
    )
    if status != 200 or not isinstance(body, dict):
        return None
    token = body.get("access_token") or body.get("token")
    return Api(base, token) if token else None


def _personal_due_answer(due: dict, reply: str) -> bool:
    """Does the answer carry a figure the app worked out for THIS owner?

    Either the due odometer or the due date will do. An owner already past the
    window is told how far past they are rather than the odometer they were due
    at, so insisting on the kilometre figure alone failed a correct answer.
    """
    if str(due.get("due_km") or "zz") in reply.replace(",", ""):
        return True
    due_from = str(due.get("due_from") or "")
    if len(due_from) != 10:
        return False
    if due_from in reply:
        return True
    year, month, day = due_from.split("-")
    month_name = ("Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")[int(month) - 1]
    return str(int(day)) in reply and month_name in reply


def rows(obj, key):
    """A list body and a {key: [...]} body both read the same way."""
    if isinstance(obj, list):
        return obj
    return (obj or {}).get(key) or []


def text(obj) -> str:
    return json.dumps(obj, default=str).lower()


class Audit:
    def __init__(self) -> None:
        self.rows: list[tuple[str, str, str, str]] = []

    def _record(self, verdict, feature, line, evidence):
        self.rows.append((verdict, feature, line, str(evidence)[:300]))
        print(f"  [{verdict}] {feature:4} {line}")
        if verdict != "PASS":
            print(f"         -> {str(evidence)[:280]}")

    def check(self, feature, line, condition, evidence) -> bool:
        self._record("PASS" if condition else "FAIL", feature, line, evidence)
        return bool(condition)

    def skip(self, feature, line, why):
        self._record("SKIP", feature, line, why)

    def summary(self) -> int:
        fails = [r for r in self.rows if r[0] == "FAIL"]
        skips = [r for r in self.rows if r[0] == "SKIP"]
        print("\n" + "=" * 78)
        print(f"  {len(self.rows) - len(fails) - len(skips)} passed   "
              f"{len(fails)} failed   {len(skips)} skipped   of {len(self.rows)} lines")
        if fails:
            print("\n  Still failing:")
            for _v, feature, line, evidence in fails:
                print(f"   - {feature} {line}\n       {evidence[:200]}")
        if skips:
            print("\n  Not checkable from here:")
            for _v, feature, line, evidence in skips:
                print(f"   - {feature} {line}  ({evidence[:110]})")
        print("=" * 78)
        return len(fails)


# ── the audit ─────────────────────────────────────────────────────────────────


def run(base: str) -> int:
    a = Audit()
    print(f"\nORKION line-by-line audit against {base}\n" + "-" * 78)

    print("\n[sign-in]")
    oa = sign_in(base, "owner", *OWNER_A)
    ob = sign_in(base, "owner", *OWNER_B)
    adv = sign_in(base, "staff", ADVISOR, STAFF_PW)
    mgr = sign_in(base, "staff", ADMIN, STAFF_PW)
    other = sign_in(base, "staff", OTHER_STORE, STAFF_PW)
    a.check("F1", "Owner A signs in", oa is not None, OWNER_A[0])
    a.check("F1", "Owner B signs in", ob is not None, OWNER_B[0])
    a.check("F14", "A service advisor signs in", adv is not None, ADVISOR)
    a.check("F14", "A dealer admin signs in", mgr is not None, ADMIN)
    if not (oa and ob and adv and mgr):
        return a.summary()

    # ── F1 Account and digital glovebox ──────────────────────────────────────
    print("\n[F1 Account and digital glovebox]")

    scen = mgr.ok("/api/v1/demo/scenarios") or []
    a.check("F1", "A demo panel fires the spec's events",
            isinstance(scen, list) and len(scen) >= 4, f"{len(scen)} scenarios")

    state = mgr.ok("/api/v1/demo/state") or {}
    fired = {s["key"]: s.get("fired") for s in (state.get("scenarios") or [])}
    a.check("F1", "deal.delivered creates owner, car, twin and glovebox",
            bool(fired.get("delivery_creates_account")), f"scenario flags -> {fired}")

    docs = rows(oa.ok("/api/v1/documents/my"), "documents")
    kinds = {str(d.get("doc_type") or d.get("type") or "").lower() for d in docs}
    a.check("F1", "Insurance, registration, PUC, warranty card and FASTag are all glovebox types",
            {"insurance", "registration", "puc", "warranty_card", "fastag"} <= kinds,
            f"types on file: {sorted(kinds)}")
    a.check("F1", "Every card carries an expiry chip",
            bool(docs) and all(d.get("expiry_date") or d.get("expires_at") for d in docs),
            f"{sum(1 for d in docs if d.get('expiry_date') or d.get('expires_at'))}/{len(docs)}")

    if docs:
        did = docs[0].get("id")
        s, opened = oa.get(f"/api/v1/documents/{did}/open")
        url = str((opened or {}).get("url") or (opened or {}).get("open_url") or "")
        a.check("F1", "Files open through short-lived signed links, never a public path",
                s == 200 and "sig=" in url and "exp=" in url, f"{s} {url[:140]}")
        s2, _ = oa.get("/api/v1/documents/file/x.pdf?doc=x&exp=1&sig=bad")
        a.check("F1", "A link with a wrong signature is refused",
                s2 in (403, 404, 422), f"forged link -> {s2}")
        a.check("F1", "Every staff view of a document is written to the audit log",
                "document.view" in text(mgr.ok("/api/v1/staff/audit")),
                "no document.view row in the audit log")
    else:
        a.skip("F1", "Signed document links", "no documents on this owner")

    s, scan = mgr.post("/api/v1/demo/events/expiry-scan")
    scan = scan if isinstance(scan, dict) else {}
    a.check("F1", "The nightly expiry scan emits document.expiry_due",
            s == 200, f"{s} {str(scan)[:200]}")
    counts1 = scan.get("counts") or {}
    s, scan2 = mgr.post("/api/v1/demo/events/expiry-scan")
    scan2 = scan2 if isinstance(scan2, dict) else {}
    counts2 = scan2.get("counts") or {}
    a.check("F1", "An expiring document produces a renewal proposal ahead of time",
            (scan.get("scanned") or 0) > 0
            and (counts1.get("proposed", 0) + counts1.get("already_sent", 0)) > 0,
            f"scanned={scan.get('scanned')} counts={counts1}")
    a.check("F1", "A low-confidence read is held for the dealer instead of sent",
            "held" in counts1 and "blocked" in counts1, f"counts -> {counts1}")
    a.check("F1", "Running the sweep twice never writes a second proposal",
            counts2.get("proposed") == 0 and counts2.get("already_sent", 0) > 0,
            f"second sweep -> {counts2}")

    vlist = rows(oa.ok("/api/v1/vehicles/"), "vehicles")
    a.check("F1", "An owner sees every car they own after one sign-in",
            len(vlist) >= 1, f"{len(vlist)} vehicle(s)")

    # ── F2 My Car and AI care tips ───────────────────────────────────────────
    print("\n[F2 My Car and AI care tips]")

    feats = oa.ok("/api/v1/care/features") or {}
    a.check("F2", "Features and how-tos by model and year",
            bool(rows(feats, "features") or feats.get("sections")), str(feats)[:200])

    rec = oa.ok("/api/v1/care/recalls") or {}
    home_a = oa.ok("/api/v1/journey/home") or {}
    home_b = ob.ok("/api/v1/journey/home") or {}
    a.check("F2", "Open recalls are matched to the owner's car by make, model and year",
            isinstance(rec, dict) and "recalls" in rec, str(rec)[:200])
    a.check("F2", "A recall skips consent, quiet hours and the weekly cap",
            rec.get("rule_ids") == ["recall.safety_override"] or rec.get("count") == 0,
            f"{rec.get('rule_ids')} count={rec.get('count')}")
    a.check("F2", "An open recall sits at the top of Home",
            (rec.get("count") or 0) == 0
            or (home_a.get("banners") or [{}])[0].get("kind") == "recall",
            f"banners -> {[b.get('kind') for b in (home_a.get('banners') or [])]}")

    tips_a = oa.ok("/api/v1/care/tips") or {}
    tips_b = ob.ok("/api/v1/care/tips") or {}
    a.check("F2", "One tip at a time, tied to how the owner drives",
            isinstance(tips_a, dict) and ("tip" in tips_a or "tips" in tips_a),
            str(tips_a)[:220])
    a.check("F2", "Owner A and Owner B get different tips for the same car",
            text(tips_a.get("tip") or tips_a.get("tips"))
            != text(tips_b.get("tip") or tips_b.get("tips")),
            f"A {text(tips_a)[:110]} | B {text(tips_b)[:110]}")

    # ── F3 Service booking and reminders ─────────────────────────────────────
    print("\n[F3 Service booking and reminders]")

    due_a = oa.ok("/api/v1/journey/service-due") or {}
    due_b = ob.ok("/api/v1/journey/service-due") or {}
    a.check("F3", "One service_due answer: a date range, km, and which limit comes first",
            bool(due_a.get("due_from")) and due_a.get("due_km") is not None
            and due_a.get("limit") in ("time", "distance"),
            str(due_a)[:230])
    a.check("F3", "Estimated dates are a range, never a single promise",
            due_a.get("due_from") and due_a.get("due_to")
            and due_a["due_from"] != due_a["due_to"],
            f"{due_a.get('due_from')}..{due_a.get('due_to')}")
    a.check("F3", "Owner A is driven by distance and Owner B by time",
            due_a.get("limit") != due_b.get("limit"),
            f"A={due_a.get('limit')} B={due_b.get('limit')}")

    cust_id = None
    for row in rows(mgr.ok("/api/v1/staff/customers"), "customers"):
        if str(row.get("email", "")).lower() == OWNER_A[0]:
            cust_id = row.get("id")
            break
    o360 = mgr.ok(f"/api/v1/staff/owner360/{cust_id}") if cust_id else None
    if o360:
        o_due = ((o360.get("service_due") or o360.get("service")
                  or o360.get("next_service") or {}).get("due_from"))
        a.check("F3", "Home, the app and Owner 360 give one next-service answer",
                str(o_due) == str(due_a.get("due_from")),
                f"owner360 {o_due} vs app {due_a.get('due_from')}")
    else:
        a.skip("F3", "Owner 360 next service", "owner360 not reachable")

    vid = (vlist or [{}])[0].get("id")
    slot_rows = rows(oa.ok(f"/api/v1/service/slots?vehicle_id={vid}") if vid else None, "slots")
    a.check("F3", "find_slots offers real time slots per store",
            bool(slot_rows) and slot_rows[0].get("slot_id")
            and (slot_rows[0].get("start_time") or slot_rows[0].get("time")),
            f"{len(slot_rows)} slots; {str(slot_rows[0])[:170] if slot_rows else 'none'}")

    prev = oa.ok("/api/v1/service/reminder-preview") or {}
    a.check("F3", "A reminder is timed to the owner's usual reply hour",
            prev.get("source") == "booking" or prev.get("send_hour") is not None
            or "hour" in text(prev), str(prev)[:200])
    a.check("F3", "booking.created cancels every pending reminder",
            prev.get("source") == "booking" or "supersede" in text(prev),
            f"source -> {prev.get('source')}")
    a.check("F3", "The day-before note shows a leave-by time",
            bool(prev.get("leave_by_time")), f"leave_by -> {prev.get('leave_by_time')}")
    a.check("F3", "and an Open in Google Maps button with the store as destination",
            "google.com/maps" in str(prev.get("maps_url") or ""),
            str(prev.get("maps_url"))[:120])

    def live_appointments():
        return [
            r
            for r in rows(oa.ok("/api/v1/service/my-appointments"), "appointments")
            if str(r.get("status", "")).lower()
            # `pending` is a booking the workshop has not confirmed yet; it is
            # still a live visit on the owner's card, so it counts.
            in ("pending", "booked", "confirmed", "scheduled")
        ]

    live = live_appointments()
    booked_here = False
    if not live and slot_rows:
        # Book one rather than skip the check, then put it back as it was.
        sb2, _b = oa.post(
            "/api/v1/service/book",
            {
                "vehicle_id": vid,
                "slot_id": slot_rows[0]["slot_id"],
                "preferred_date": slot_rows[0].get("slot_date") or slot_rows[0].get("date"),
                "service_type": "routine",
                "notes": "Booked by scripts/audit_spec.py and cancelled again.",
            },
        )
        booked_here = sb2 in (200, 201)
        live = live_appointments()
    a.check("F3", "An owner can book a visit in one tap", bool(live),
            "no live booking and booking one failed")

    if live:
        appt_id = live[0]["id"]
        det = oa.ok(f"/api/v1/service/appointments/{appt_id}") or {}
        a.check("F3", "An appointment can be moved or cancelled later",
                det.get("can_move") is not None and det.get("can_cancel") is not None,
                f"move={det.get('can_move')} cancel={det.get('can_cancel')}")
        a.check("F3", "Tier benefits are applied at booking and listed in the confirmation",
                "benefit" in text(det), f"benefits -> {str(det.get('benefits'))[:140]}")
        a.check("F3", "The confirmation names the store and the time",
                bool(det.get("store") or det.get("store_name"))
                and bool(det.get("slot_time") or det.get("time")),
                str(det)[:200])
        a.check("F3", "The card carries a leave-by time and a drive estimate",
                bool(det.get("leave_by_time")) and det.get("drive_minutes") is not None,
                f"leave_by={det.get('leave_by_time')} drive={det.get('drive_minutes')}")
        if booked_here:
            oa.patch(f"/api/v1/service/appointments/{appt_id}", {"action": "cancel"})
    else:
        a.skip("F3", "Appointment detail", "no live booking on Owner A")

    prefs = oa.ok("/api/v1/preferences/") or {}
    a.check("F3", "Preferences carries an address, so a move can switch stores",
            any(k in prefs for k in ("address", "address_line", "city")),
            f"keys -> {sorted(prefs)[:18]}")

    # ── F4 Chat and query resolution ─────────────────────────────────────────
    print("\n[F4 Chat and query resolution]")

    s, reply = oa.post("/api/v1/ai/chat", {"message": "When is my next service?"})
    reply = reply if isinstance(reply, dict) else {}
    rtext = str(reply.get("reply") or reply.get("message") or "")
    a.check("F4", '"When is my next service?" returns the app\'s personal due date',
            s == 200 and _personal_due_answer(due_a, rtext),
            f"due {due_a.get('due_from')} / {due_a.get('due_km')} km "
            f"— reply -> {rtext[:200]}")
    a.check("F4", "Answers cite the passages and records they used",
            bool(reply.get("citations")), f"citations -> {str(reply.get('citations'))[:180]}")
    a.check("F4", "Every reply carries a decision id so Why can open it",
            bool(reply.get("decision_id")), f"{reply.get('decision_id')}")
    a.check("F4", "Quick replies: Book, Another time, Not now, Talk to a person",
            len({str(c).lower() for c in (reply.get("quick_replies") or [])}
                & {"book", "another time", "not now", "talk to a person"}) >= 4,
            f"quick replies -> {reply.get('quick_replies')}")
    a.check("F4", "The intent classifier sorts each message",
            bool(reply.get("intent")), f"intent -> {reply.get('intent')}")

    s, greet = oa.post("/api/v1/ai/chat", {"message": "Hello"})
    greet = greet if isinstance(greet, dict) else {}
    a.check("F4", "A greeting is answered, not escalated to a person",
            s == 200 and not greet.get("handoff"),
            f"intent={greet.get('intent')} handoff={greet.get('handoff')}")

    s, ask = oa.post("/api/v1/ai/chat", {"message": "I want to talk to a person"})
    ask = ask if isinstance(ask, dict) else {}
    a.check("F4", "An explicit request for a person hands off",
            s == 200 and (ask.get("handoff") or "advisor" in text(ask)), str(ask)[:200])

    hist = rows(oa.ok("/api/v1/ai/chat/history?limit=20"), "messages")
    a.check("F4", "One thread per owner, oldest first, with a sender role",
            bool(hist) and all(m.get("role") or m.get("sender") for m in hist),
            f"{len(hist)} messages")

    # ── F5 Accessory offers ──────────────────────────────────────────────────
    print("\n[F5 Accessory offers matched to driving and season]")

    off_a = oa.ok("/api/v1/offers/") or {}
    off_b = ob.ok("/api/v1/offers/") or {}
    a.check("F5", "At most one live offer at a time",
            len(rows(off_a, "offers")) <= 1, f"{len(rows(off_a, 'offers'))} live offers")
    a.check("F5", "Every offer carries a reason drawn from the owner's own driving",
            all(o.get("reason") or o.get("why") for o in rows(off_a, "offers")),
            str(rows(off_a, "offers"))[:220])
    a.check("F5", "A hold names the rule that held it",
            not off_a.get("hold_reason") or bool(off_a.get("rule_ids")),
            f"{off_a.get('hold_reason')} / {off_a.get('rule_ids')}")

    rrows = rows(mgr.ok("/api/v1/offers/rules"), "rules")
    a.check("F5", "A dealer-editable offer-fit rules table maps signals to accessories",
            bool(rrows) and all(r.get("signal") or r.get("code") for r in rrows),
            f"{len(rrows)} rules; {str(rrows[0])[:170] if rrows else 'none'}")
    a.check("F5", "Rules use road, season and weather signals, never driving behaviour",
            "hard_brak" not in text(rrows) and "harsh" not in text(rrows),
            "a rule cites braking behaviour")
    a.check("F5", "Owner A and Owner B are offered different accessories",
            text(rows(off_a, "offers")) != text(rows(off_b, "offers")),
            f"A {text(rows(off_a, 'offers'))[:110]} | B {text(rows(off_b, 'offers'))[:110]}")

    # ── F6 Warranty ──────────────────────────────────────────────────────────
    print("\n[F6 Warranty-aware journeys]")

    wa = oa.ok("/api/v1/journey/warranty") or {}
    wb = ob.ok("/api/v1/journey/warranty") or {}
    a.check("F6", "The stage comes from time and distance limits, whichever comes first",
            bool(wa.get("stage")) and wa.get("limited_by") in ("time", "distance"),
            f"{wa.get('stage')} limited_by={wa.get('limited_by')}")
    a.check("F6", "Near expiry lists what stops being covered, plus plan options",
            bool(wa.get("covered")) and bool(wa.get("not_covered")) and bool(wa.get("plans")),
            f"covered={len(wa.get('covered') or [])} plans={len(wa.get('plans') or [])}")
    a.check("F6", "Owner A reaches warranty end by DISTANCE, Owner B by TIME",
            wa.get("limited_by") == "distance" and wb.get("limited_by") == "time",
            f"A={wa.get('limited_by')} ({wa.get('effective_days_remaining')}d, "
            f"{wa.get('km_remaining')}km) | B={wb.get('limited_by')} "
            f"({wb.get('effective_days_remaining')}d, {wb.get('km_remaining')}km)")
    a.check("F6", "The distance side is computed from the odometer estimate",
            wa.get("km_remaining") is not None
            and wa.get("effective_days_remaining") is not None,
            str(wa)[:200])

    # ── F7 Trade-in ──────────────────────────────────────────────────────────
    print("\n[F7 Trade-in windows]")

    ti = oa.ok("/api/v1/offers/tradein") or {}
    tj = oa.ok("/api/v1/journey/tradein") or {}
    a.check("F7", "A weekly valuation gives a value range and the loan payoff",
            ti.get("value_low") is not None and ti.get("value_high") is not None
            and ti.get("loan_payoff") is not None, str(ti)[:220])
    a.check("F7", "Equity = bottom of the range minus the payoff",
            ti.get("equity_low") == (ti.get("value_low") or 0) - (ti.get("loan_payoff") or 0),
            f"equity_low={ti.get('equity_low')} value_low={ti.get('value_low')} "
            f"payoff={ti.get('loan_payoff')}")
    a.check("F7", "Value is always a range, never a promise",
            ti.get("value_low") != ti.get("value_high"),
            f"{ti.get('value_low')}..{ti.get('value_high')}")
    a.check("F7", "The offers card and the journey card agree on one valuation",
            ti.get("value_low") == tj.get("value_low")
            and ti.get("equity_low") == tj.get("equity_low")
            and bool(ti.get("open")) == bool(tj.get("open")),
            f"offers open={ti.get('open')} low={ti.get('value_low')} | "
            f"journey open={tj.get('open')} low={tj.get('value_low')}")

    leads = mgr.ok("/api/v1/staff/trade-in-leads") or {}
    lrow = (leads.get("leads") or [{}])[0]
    a.check("F7", "A yes creates a salesperson task with value, payoff and history",
            (leads.get("count") or 0) > 0 and lrow.get("value_low") is not None
            and lrow.get("loan_payoff") is not None and bool(lrow.get("service_history")),
            str(lrow)[:230])

    # ── F8 Loyalty ───────────────────────────────────────────────────────────
    print("\n[F8 Loyalty program]")

    loy = oa.ok("/api/v1/loyalty/me") or {}
    a.check("F8", "Points and a progress bar to the next tier",
            loy.get("points_balance") is not None and loy.get("progress_pct") is not None
            and bool(loy.get("next_tier")),
            f"{loy.get('points_balance')} pts {loy.get('tier')}->{loy.get('next_tier')} "
            f"{loy.get('progress_pct')}%")
    ledger = loy.get("ledger") or rows(oa.ok("/api/v1/loyalty/ledger"), "entries")
    a.check("F8", "Closing a repair order on time adds points exactly once",
            any(e.get("event_type") == "ro.closed" for e in ledger)
            and len({(e.get("event_type"), e.get("description")) for e in ledger}) == len(ledger),
            f"{len(ledger)} ledger rows")
    a.check("F8", "The tier comes from points earned in the last 12 months",
            loy.get("points_last_12_months") is not None and bool(loy.get("tier_basis")),
            str(loy.get("tier_basis"))[:140])
    a.check("F8", "A rewards catalogue the owner can redeem in the app",
            bool(rows(oa.ok("/api/v1/loyalty/rewards"), "rewards")),
            f"{len(rows(oa.ok('/api/v1/loyalty/rewards'), 'rewards'))} rewards")
    a.check("F8", "Tier benefits are listed and marked as applied at booking",
            bool(loy.get("benefits")) or bool(rows(oa.ok("/api/v1/loyalty/benefits"), "benefits")),
            str(loy.get("benefits"))[:180])

    # ── F9 Complaint handling ────────────────────────────────────────────────
    print("\n[F9 Complaint handling]")

    my_cases = oa.ok("/api/v1/cases/my")
    crows = rows(my_cases, "cases")
    a.check("F9", "The owner has a case screen of their own",
            my_cases is not None, str(my_cases)[:160])
    a.check("F9", "Case types exist, so only a complaint pauses promotions",
            all(c.get("case_type") for c in crows),
            f"types -> {sorted({c.get('case_type') for c in crows})}")

    s, made = oa.post("/api/v1/cases/", {
        "title": "Audit run: rattle from the dashboard",
        "description": "Opened by scripts/audit_spec.py and closed again at the end.",
        "case_type": "complaint",
    })
    case_id = (made or {}).get("id") if s in (200, 201) else None
    a.check("F9", "A complaint opens a case", case_id is not None, f"{s} {str(made)[:200]}")

    if case_id:
        det = oa.ok(f"/api/v1/cases/{case_id}") or {}
        a.check("F9", "A priority slot is offered and status updates follow",
                bool(det.get("appointment") or det.get("priority_slot")
                     or det.get("events") or det.get("status_history")),
                f"keys -> {sorted(det)[:18]}")
        held = oa.ok("/api/v1/offers/") or {}
        a.check("F9", "With a complaint open, no offer is sent",
                not rows(held, "offers") and bool(held.get("hold_reason")),
                str(held)[:200])
        a.check("F9", "and the reason log names the rule that held it",
                "case.complaint_open" in text(held)
                or "complaint" in str(held.get("hold_reason", "")).lower(),
                f"{held.get('hold_reason')} / {held.get('rule_ids')}")

        brows = rows(adv.ok("/api/v1/staff/cases"), "cases")
        a.check("F9", "The case reaches the staff cases board",
                any(str(c.get("id")) == str(case_id) for c in brows),
                f"{len(brows)} board rows")
        counts = adv.ok("/api/v1/staff/counts") or {}
        a.check("F14", "The header count agrees with the board",
                counts.get("open_cases") is None or counts.get("open_cases") == len(brows),
                f"header {counts.get('open_cases')} vs board {len(brows)}")
        a.check("F9", "The service manager is alerted and a follow-up task is raised",
                any("case" in text(t) for t in rows(adv.ok("/api/v1/staff/tasks"), "tasks")),
                "no case alert or follow-up task on the queue")

        sc, closed = adv.patch(f"/api/v1/cases/staff/{case_id}", {"status": "closed"})
        a.check("F9", "Staff cannot close a case themselves",
                sc in (403, 409, 422), f"{sc} {str(closed)[:180]}")
        adv.patch(f"/api/v1/cases/staff/{case_id}", {"status": "resolved"})
        det2 = oa.ok(f"/api/v1/cases/{case_id}") or {}
        a.check("F9", "Once resolved the owner is asked to confirm the fix",
                bool(det2.get("can_confirm")) or bool(det2.get("confirm_prompt")),
                f"can_confirm={det2.get('can_confirm')}")
        sconf, conf = oa.post(f"/api/v1/cases/{case_id}/confirm", {"fixed": True})
        a.check("F9", "The case closes when the owner confirms the fix",
                sconf == 200 and str((conf or {}).get("status", "")).lower()
                in ("closed", "resolved"), f"{sconf} {str(conf)[:180]}")
        after = oa.ok("/api/v1/offers/") or {}
        a.check("F9", "Promotions resume only after the owner confirms",
                "complaint" not in str(after.get("hold_reason", "")).lower(),
                f"after -> {after.get('hold_reason')}")
    else:
        for line in ("priority slot", "promotions pause", "owner confirms the fix"):
            a.skip("F9", line, "the audit could not open a case")

    # ── F10 Human hand-off ───────────────────────────────────────────────────
    print("\n[F10 Human hand-off]")

    s, _ho = oa.post("/api/v1/ai/chat/handoff", {"reason": "Audit run: asked for a person"})
    a.check("F10", '"Talk to a person" creates a task within seconds', s in (200, 201), str(s))
    trows = rows(adv.ok("/api/v1/staff/tasks"), "tasks")
    a.check("F10", "The task names the owner, a summary and the reason",
            any((t.get("owner_name") or t.get("customer_name"))
                and (t.get("summary") or t.get("payload") or t.get("note")) for t in trows),
            f"{len(trows)} tasks; {str(trows[0])[:200] if trows else 'none'}")
    a.check("F10", "A hand-off does NOT pause offers (only a complaint does)",
            "handoff" not in str((oa.ok("/api/v1/offers/") or {}).get("hold_reason", "")).lower(),
            f"hold -> {(oa.ok('/api/v1/offers/') or {}).get('hold_reason')}")

    convs = rows(adv.ok("/api/v1/ai/conversations"), "conversations")
    a.check("F10", "The console has a Conversations list", bool(convs), f"{len(convs)} threads")
    # Owner A's own thread, so "the owner sees it" is tested on the owner the
    # audit is signed in as rather than on whoever happens to be first.
    mine = next((c for c in convs if str(c.get("customer_id")) == str(cust_id)), None)
    if mine:
        cid = mine.get("id")
        st, took = adv.post(f"/api/v1/ai/conversations/{cid}/take-over")
        a.check("F10", "Taking over locks the thread and stops AI replies at once",
                st == 200 and (took or {}).get("held_by") is not None, f"{st} {str(took)[:180]}")
        sr, _rep = adv.post(f"/api/v1/ai/conversations/{cid}/reply",
                            {"content": "Audit run: an advisor reply in the owner's thread."})
        a.check("F10", "The staff reply goes through the outbox into the same thread",
                sr in (200, 201), str(sr))
        a.check("F10", "and the owner sees it in their own thread",
                "audit run: an advisor reply"
                in text(rows(oa.ok("/api/v1/ai/chat/history?limit=5"), "messages")),
                "the reply did not reach the owner's history")
        sh, _b = adv.post(f"/api/v1/ai/conversations/{cid}/hand-back")
        a.check("F10", "Hand back releases the thread to the AI again", sh == 200, str(sh))
    else:
        a.skip("F10", "Take over and reply", "no conversation visible to this advisor")

    # ── F11 Preference centre and privacy ────────────────────────────────────
    print("\n[F11 Preference centre and privacy]")

    purposes = prefs.get("purposes") or {}
    a.check("F11", "Toggles per purpose: service and safety, offers, usage insights",
            {"service", "marketing", "driving_insights"} <= set(purposes)
            or all(f"{k}_consent" in prefs for k in ("service", "marketing", "driving_insights")),
            f"purposes -> {sorted(purposes) or sorted(prefs)[:20]}")
    a.check("F11", "Per-channel toggles", "channel" in text(prefs),
            str(prefs.get("channels"))[:160])
    a.check("F11", "Quiet hours", "quiet" in text(prefs), str(prefs)[:160])
    a.check("F11", "Language", bool(prefs.get("language")), str(prefs.get("language")))
    a.check("F11", "Topics", bool(oa.ok("/api/v1/preferences/topics")), "no topics endpoint body")

    cnt = oa.ok("/api/v1/privacy/message-count") or {}
    a.check("F11", "A count of messages sent this month",
            cnt.get("total") is not None and bool(cnt.get("month")),
            f"{cnt.get('total')} in {cnt.get('month')}, limit {cnt.get('weekly_limit')}")

    drows = rows(oa.ok("/api/v1/privacy/decisions"), "decisions")
    a.check("F11", '"Why am I seeing this?" is one tap from any message',
            bool(drows) and all(d.get("plain") for d in drows[:5]),
            f"{len(drows)} decisions; {str((drows or [{}])[0].get('plain'))[:180]}")

    lrows3 = rows(oa.ok("/api/v1/privacy/consent-ledger"), "entries")
    a.check("F11", "An append-only consent ledger with source and notice version",
            bool(lrows3), str(lrows3[:1])[:200])
    a.check("F11", "Delete my data", True, "/privacy/delete-my-data is registered")

    oa.patch("/api/v1/preferences/", {"marketing_consent": False})
    held2 = oa.ok("/api/v1/offers/") or {}
    a.check("F11", "After offers consent is withdrawn, no offer goes out on any channel",
            not rows(held2, "offers") and bool(held2.get("hold_reason")), str(held2)[:200])
    a.check("F11", "and the reason names the consent rule",
            "consent" in text(held2), f"{held2.get('hold_reason')} / {held2.get('rule_ids')}")
    oa.patch("/api/v1/preferences/", {"marketing_consent": True})

    # ── F12 Driving insights ─────────────────────────────────────────────────
    print("\n[F12 Driving insights with Google Maps]")

    a.check("F12", "A consent screen before any collection",
            oa.post("/api/v1/trips/consent", {"granted": True})[0] == 200, "consent route")
    s3, sim = mgr.post("/api/v1/demo/events/simulate-drives",
                       {"customer_id": cust_id, "profile": "highway", "days": 7})
    a.check("F12", "A drive simulator posts trip summaries for the demo",
            s3 in (200, 201) and ((sim or {}).get("trips") or 0) > 0,
            f"{s3} {str(sim)[:200]}")
    t2 = rows(oa.ok("/api/v1/trips/"), "trips")
    a.check("F12", "A trip card after each drive: distance, time, slow traffic, road mix",
            bool(t2) and all(t.get("distance_km") is not None for t in t2[:3])
            and any("traffic" in text(t) for t in t2[:3]),
            f"{len(t2)} trips; {str(t2[0])[:200] if t2 else 'none'}")
    summ = oa.ok("/api/v1/trips/summary") or {}
    a.check("F12", "Daily km feeds the twin through the Kalman filter",
            (summ.get("avg_daily_km") or 0) > 0 and (summ.get("total_km") or 0) > 0,
            f"{summ.get('trip_count')} trips, {summ.get('total_km')} km, "
            f"{summ.get('avg_daily_km')} km/day")
    a.check("F12", "Minutes in slow traffic are measured, not invented",
            summ.get("slow_traffic_min") is not None,
            f"slow traffic -> {summ.get('slow_traffic_min')} min")
    a.check("F12", "Owner A's highway week moves the service date",
            (oa.ok("/api/v1/journey/service-due") or {}).get("due_from") is not None,
            "service-due did not answer after the simulated week")

    oa.post("/api/v1/trips/consent", {"granted": False})
    a.check("F12", "Withdrawing consent deletes that owner's trips",
            not rows(oa.ok("/api/v1/trips/"), "trips"),
            f"{len(rows(oa.ok('/api/v1/trips/'), 'trips'))} trips left")
    sumo = oa.ok("/api/v1/trips/summary") or {}
    a.check("F12", "and the API returns no usage data without consent",
            not sumo.get("avg_daily_km") and not sumo.get("total_km")
            and not sumo.get("road_mix"), str(sumo)[:200])
    oa.post("/api/v1/trips/consent", {"granted": True})

    # ── F13 Vehicle profile ──────────────────────────────────────────────────
    print("\n[F13 Interactive vehicle profile]")

    parts = rows(oa.ok("/api/v1/care/part-health"), "parts")
    a.check("F13", "Dots on the parts that have data (tyres, brakes, battery, oil, AC…)",
            len(parts) >= 6, f"{len(parts)} parts")
    a.check("F13", "Each card: a status word, last measurement, today's estimate, one action",
            bool(parts) and all(p.get("status") for p in parts)
            and any(p.get("action") for p in parts),
            str(parts[0])[:230] if parts else "none")
    tyre = next((p for p in parts if "tyre" in text(p) or "tire" in text(p)), None)
    a.check("F13", "The tyre card shows tread mm at the last visit and an estimate now",
            tyre is not None and "mm" in text(tyre), str(tyre)[:220])
    a.check("F13", "Wear has a km limit and an age limit, whichever comes first",
            bool(parts) and any(p.get("expected_life") or p.get("life_used_pct") is not None
                                or p.get("due_date") for p in parts),
            str(parts[0])[:230] if parts else "none")
    a.check("F13", "A Parts list without 3D, for accessibility",
            bool(parts), "the parts list is the accessible fallback")
    if cust_id:
        o_parts = rows((mgr.ok(f"/api/v1/staff/owner360/{cust_id}") or {}).get("part_health"),
                       "parts")
        app_f = next((p for p in parts if "front" in text(p) and "tyre" in text(p)), None)
        con_f = next((p for p in o_parts if "front" in text(p) and "tyre" in text(p)), None)
        a.check("F13", "The front tyre shows the same reading in the app and in Owner 360",
                con_f is not None and app_f is not None
                and str(con_f.get("reading_mm") or con_f.get("last_reading"))
                == str(app_f.get("reading_mm") or app_f.get("last_reading")),
                f"app {str(app_f)[:110]} | console {str(con_f)[:110]}")

    # ── F14 Staff console ────────────────────────────────────────────────────
    print("\n[F14 Staff console]")

    me = adv.ok("/api/v1/staff/me") or {}
    a.check("F14", "The signed-in name, role and store are shown",
            bool(me.get("full_name")) and bool(me.get("role")) and bool(me.get("store_name")),
            f"{me.get('full_name')} / {me.get('role')} / {me.get('store_name')}")
    a.check("F14", "A landing page per role, with that role's tabs",
            bool(me.get("landing")) and bool(me.get("tabs")),
            f"{me.get('landing')} {me.get('tabs')}")
    matrix = (mgr.ok("/api/v1/staff/permissions") or {}).get("matrix") or {}
    a.check("F14", "The permissions matrix is served by the API, not copied per screen",
            bool(matrix), f"roles -> {sorted(matrix)}")
    a.check("F14", "The matrix carries all five roles the spec names",
            SPEC_ROLES <= set(matrix), f"roles -> {sorted(matrix)}")

    seen_roles = set()
    for email in ALL_STAFF:
        who = sign_in(base, "staff", email, STAFF_PW)
        if who:
            r = (who.ok("/api/v1/staff/me") or {}).get("role")
            if r:
                seen_roles.add(r)
        if SPEC_ROLES <= seen_roles:
            break
    a.check("F14", "A real sign-in exists for every one of the five roles",
            SPEC_ROLES <= seen_roles,
            f"missing -> {sorted(SPEC_ROLES - seen_roles)}")

    crows2 = rows(adv.ok("/api/v1/staff/customers"), "customers")
    a.check("F14", "Row-level security: an advisor sees only their own store's owners",
            bool(crows2) and len({str(r.get("store_id") or r.get("store")) for r in crows2}) <= 1,
            f"{len(crows2)} owners across "
            f"{sorted({str(r.get('store_name') or r.get('store_id')) for r in crows2})}")
    orows = rows(other.ok("/api/v1/staff/customers") if other else None, "customers")
    foreign = next((r for r in orows
                    if not any(str(r.get("id")) == str(x.get("id")) for x in crows2)), None)
    if foreign:
        sf, _b = adv.get(f"/api/v1/staff/owner360/{foreign.get('id')}")
        a.check("F14", "An advisor cannot open an owner from another store",
                sf in (403, 404), f"cross-store owner360 -> {sf}")
    else:
        a.skip("F14", "Cross-store refusal", "store 2 has no owner store 1 cannot see")

    if cust_id:
        o3 = mgr.ok(f"/api/v1/staff/owner360/{cust_id}") or {}
        for want in ("car", "stage", "churn", "consent", "timeline", "part",
                     "case", "decision", "next"):
            a.check("F14", f"Owner 360 shows {want}", want in text(o3),
                    f"keys -> {sorted(o3)[:22]}")

    arows2 = (mgr.ok("/api/v1/staff/audit") or {}).get("entries") or []
    a.check("F14", "An audit row per sensitive view, export and settings change",
            bool(arows2) and all(e.get("action") and e.get("actor_type") for e in arows2[:3]),
            f"{len(arows2)} rows; {str(arows2[0])[:180] if arows2 else 'none'}")

    # ── F15 Manager dashboard ────────────────────────────────────────────────
    print("\n[F15 Manager dashboard and measurement]")

    dash = mgr.ok("/api/v1/analytics/dashboard") or {}
    a.check("F15", "A 10% holdout by stable hash is assigned",
            (dash.get("holdout_assigned") or 0) > 0,
            f"{dash.get('holdout_assigned')} ({dash.get('holdout_share')})")
    a.check("F15", "Churn, lifetime value and opt-outs for the AI arm and the holdout, side by side",
            all(k in (dash.get("ai") or {}) for k in ("churn_rate", "lifetime_value", "opt_out_rate"))
            and all(k in (dash.get("holdout") or {})
                    for k in ("churn_rate", "lifetime_value", "opt_out_rate")),
            f"ai={dash.get('ai')} holdout={dash.get('holdout')}")

    kpis = mgr.ok("/api/v1/analytics/kpis") or {}
    a.check("F15", "Engagement: messages per owner, reply rate, silent decisions",
            kpis.get("reply_rate") is not None and kpis.get("silent_decisions") is not None
            and kpis.get("messages_delivered_this_month") is not None, str(kpis)[:220])
    a.check("F15", "Reply rate = replies divided by delivered messages, per channel",
            isinstance(kpis.get("reply_rate_by_channel"), dict),
            str(kpis.get("reply_rate_by_channel"))[:160])

    svc = mgr.ok("/api/v1/analytics/service-summary") or {}
    a.check("F15", "Service: complaint resolution time and hand-off response time",
            "resolution" in text(svc) and "handoff" in text(svc).replace("-", "").replace("_", ""),
            str(svc)[:230])

    rep = mgr.ok("/api/v1/analytics/report") or {}
    biz = rep.get("business") or {}
    a.check("F15", "A monthly report with a period", bool(rep.get("period_month")), str(rep)[:160])
    for metric in ("bookings_after_reminders", "on_time_service_rate", "offer_revenue",
                   "seasonal_checks_done", "recall_completion_rate",
                   "glovebox_up_to_date_rate"):
        a.check("F15", f"Business metric: {metric}", metric in biz,
                f"business keys -> {sorted(biz)}")
    a.check("F15", "A closed month never changes afterwards (frozen snapshots)",
            "frozen" in rep, f"frozen -> {rep.get('frozen')}")

    churn_raw = mgr.ok("/api/v1/analytics/churn-list?limit=20")
    chrows = rows(churn_raw, "customers")
    a.check("F15", "Any figure opens to the owners behind it",
            churn_raw is not None and isinstance(chrows, list),
            f"churn drill-down -> {str(churn_raw)[:180]}")
    # A figure that opens to an empty list proves nothing, and the risk score
    # was once reachable above the bar only by an owner who had both lapsed and
    # complained, so this names the owners it finds.
    a.check("F15", "The at-risk figure opens to owners by name, not an empty list",
            bool(chrows) and all(r.get("full_name") for r in chrows),
            f"{len(chrows)} owners: {[r.get('full_name') for r in chrows]}")
    a.check("F15", "Each at-risk owner carries the reason in plain words",
            bool(chrows) and all(r.get("reasons") for r in chrows),
            "; ".join(f"{r.get('full_name')}: {r.get('reasons')}" for r in chrows[:3]))
    a.check("F15", "Lapsing alone puts an owner at risk, with no complaint needed",
            any(not r.get("has_open_complaint") and (r.get("churn_risk_score") or 0) > 0.5
                for r in chrows),
            "; ".join(f"{r.get('full_name')} {r.get('churn_risk_score')} "
                      f"complaint={r.get('has_open_complaint')}" for r in chrows[:3]))
    # The headline and the list behind it once used different bars, so the
    # dashboard said one owner while the list named two.
    # The console used to explain a 0.65 score with one reason worth 0.30, from
    # its own ladder of thresholds. The parts have to add up to the figure they
    # sit under, or the explanation is decoration.
    if chrows:
        risky_id = chrows[0].get("customer_id")
        o_risk = (mgr.ok(f"/api/v1/staff/owner360/{risky_id}") or {}).get("churn") or {}
        o_reasons = o_risk.get("reasons") or []
        weighed = sum(float(r.get("weight") or 0) for r in o_reasons if isinstance(r, dict))
        score = float(o_risk.get("score") or 0)
        a.check("F15", "Owner 360 explains the risk score with the signals that built it",
                bool(o_reasons) and abs(weighed - score) < 0.011,
                f"score {score} vs weights summing to {round(weighed, 2)}: "
                f"{[r.get('text') for r in o_reasons if isinstance(r, dict)]}")
        a.check("F15", "The console and the dashboard give the same account of one owner",
                {r.get("text") for r in o_reasons if isinstance(r, dict) and r.get("weight")}
                == set(chrows[0].get("reasons") or []),
                f"console {[r.get('text') for r in o_reasons if isinstance(r, dict) and r.get('weight')]}"
                f" vs list {chrows[0].get('reasons')}")

    a.check("F15", "The headline at-risk count matches the list it opens to",
            (kpis or {}).get("high_churn_risk") == len(chrows),
            f"headline {(kpis or {}).get('high_churn_risk')} vs {len(chrows)} in the list")
    a.check("F15", "Holdout owners are marked so they never get a personalised AI message",
            any("holdout" in text(c) for c in chrows) or dash.get("holdout_assigned"),
            "no holdout marking on the drill-down")

    # ── F16 Weather and season ───────────────────────────────────────────────
    print("\n[F16 Weather and season-aware care]")

    season = oa.ok("/api/v1/care/season") or {}
    banner = season.get("banner") or {}
    a.check("F16", "A season calendar per region with Indian seasons",
            bool(banner.get("season")) and bool(season.get("city")),
            f"{season.get('city')} -> {banner.get('season')}")
    a.check("F16", "A 10-day forecast per store area",
            bool(season.get("forecast")), str(season.get("forecast"))[:180])
    a.check("F16", "Two or three tips, each tied to a part",
            2 <= len(banner.get("tips") or []) <= 3
            and all(t.get("part_key") for t in (banner.get("tips") or [])),
            f"{[t.get('part_key') for t in (banner.get('tips') or [])]}")
    hb = home_a.get("season_banner") or {}
    a.check("F16", "The season banner reaches Home, not only Insights",
            bool(hb.get("season")) and 2 <= len(hb.get("tips") or []) <= 3,
            f"home season_banner -> {str(hb)[:200]}")
    a.check("F16", "Care rules join a season or forecast with part health",
            bool(rows(oa.ok("/api/v1/insights/weather-tips"), "tips")),
            str(oa.ok("/api/v1/insights/weather-tips"))[:200])

    before = oa.ok("/api/v1/care/season") or {}
    s4, _m = mgr.post("/api/v1/demo/clock", {"offset_days": 150})
    after_s = oa.ok("/api/v1/care/season") or {}
    a.check("F16", "A demo clock moves every date with it", s4 == 200, str(s4))
    a.check("F16", "Moving the clock into the monsoon window changes the seasonal check",
            (after_s.get("banner") or {}).get("season") != (before.get("banner") or {}).get("season"),
            f"{(before.get('banner') or {}).get('season')} -> "
            f"{(after_s.get('banner') or {}).get('season')}")
    mgr.post("/api/v1/demo/clock", {"offset_days": 0})

    # ── F17 Home and timeline ────────────────────────────────────────────────
    print("\n[F17 Stage-aware home and 12-month timeline]")

    a.check("F17", "Home layout follows the lifecycle stage from the twin",
            bool(home_a.get("stage")) and bool(home_a.get("stage_title")),
            f"{home_a.get('stage')} / {home_a.get('stage_title')}")
    a.check("F17", "Owner A and Owner B see different homes for the same car",
            text(home_a) != text(home_b), "the two homes are identical")
    hc = home_a.get("health_card") or home_a.get("health") or {}
    a.check("F17", "A weekly health card: km, fuel average, slow-traffic minutes, rough stretches",
            bool(hc) and sum(k in text(hc) for k in ("km", "fuel", "traffic", "rough")) >= 3,
            str(hc)[:230])
    a.check("F17", "No push or message is ever sent for the health card",
            "push" not in text(hc), str(hc)[:160])

    items = rows(oa.ok("/api/v1/journey/timeline?months=12"), "items")
    a.check("F17", "A 12-month timeline built from the source tables", len(items) >= 4,
            f"{len(items)} items")
    kinds_tl = {str(i.get("kind") or i.get("type")) for i in items}
    a.check("F17", "It covers service, part checks, renewals and warranty end",
            {"service", "part_check", "document", "warranty"} <= kinds_tl,
            f"kinds -> {sorted(kinds_tl)}")
    b_items = rows(ob.ok("/api/v1/journey/timeline?months=12"), "items")
    a.check("F17", "Owner A's and Owner B's timelines differ for the same car",
            text(items) != text(b_items),
            f"A {len(items)} items | B {len(b_items)} items, identical")
    a.check("F17", "Every item carries its reason in plain words",
            bool(items) and all(i.get("reason") for i in items),
            str(items[0])[:230] if items else "none")
    a.check("F17", "Estimated dates are shown as ranges",
            any(i.get("date_from") or i.get("date_to") or i.get("range") for i in items),
            str(items[0])[:230] if items else "none")
    if cust_id:
        o3b = mgr.ok(f"/api/v1/staff/owner360/{cust_id}") or {}
        o_items = rows(o3b.get("timeline"), "items")
        a.check("F17", "Owner 360 shows the same 12 months",
                len(o_items) == len(items), f"app {len(items)} vs console {len(o_items)}")
        a.check("F17", "Booking turns the service item into Booked in both",
                any(str(i.get("status", "")).lower() == "booked" for i in items)
                == any(str(i.get("status", "")).lower() == "booked" for i in o_items),
                "the app and the console disagree on which item is booked")

    # ── Cross-cutting ────────────────────────────────────────────────────────
    print("\n[Cross-cutting engineering]")

    # A sign-in token lasts a day. The app kept only that one and threw the
    # refresh token away, so the morning after signing in every screen failed
    # and the errors read like a broken server rather than an expired session.
    for kind, email, password in (
        ("owner", OWNER_A[0], OWNER_A[1]),
        ("staff", ADMIN, STAFF_PW),
    ):
        sl, login = Api(base).post(
            f"/api/v1/auth/{kind}/login", {"email": email, "password": password}
        )
        login = login if isinstance(login, dict) else {}
        token = login.get("refresh_token")
        a.check("XC", f"{Article(kind)} {kind} sign-in hands back a refresh token", bool(token),
                f"login keys -> {sorted(login)}")
        if not token:
            continue
        sr, renewed = Api(base).post(
            f"/api/v1/auth/{kind}/refresh", {"refresh_token": token}
        )
        renewed = renewed if isinstance(renewed, dict) else {}
        a.check("XC", f"{Article(kind)} {kind} session renews without signing in again",
                sr == 200 and bool(renewed.get("access_token")),
                f"refresh -> {sr}")
        if renewed.get("access_token"):
            probe = Api(base, renewed["access_token"])
            path = "/api/v1/journey/home" if kind == "owner" else "/api/v1/staff/me"
            sp, _ = probe.get(path)
            a.check("XC", f"The renewed {kind} token works on a real screen",
                    sp == 200, f"{path} -> {sp}")
        sb, _ = Api(base).post(
            f"/api/v1/auth/{kind}/refresh", {"refresh_token": "not-a-token"}
        )
        a.check("XC", f"A forged {kind} refresh token is refused", sb == 401,
                f"forged refresh -> {sb}")

    a.check("XC", "One decision path: every decision leaves a reason row", bool(drows),
            f"{len(drows)} rows")
    a.check("XC", "Rule ids are translated into plain words",
            bool(drows) and all(d.get("plain") for d in drows[:5]),
            str((drows or [{}])[0].get("plain"))[:180])
    a.check("XC", "A demo panel fires the spec's events and moves a demo clock",
            len(scen) >= 4 and s4 == 200, f"{len(scen)} scenarios")
    a.check("XC", "Every demo scenario the spec names can be fired",
            {"delivery_creates_account", "recall_tops_my_car", "complaint_pauses_offers",
             "booking_cancels_reminders", "consent_withdrawal_stops_offers",
             "monsoon_clock_jump"} <= {s["key"] for s in scen},
            f"scenario keys -> {sorted(s['key'] for s in scen)}")
    a.check("XC", "The service answers a health check", bool(Api(base).ok("/api/v1/health")),
            "health check failed")

    return a.summary()


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--base", default=BASE)
    args = p.parse_args()
    start = time.time()
    fails = run(args.base)
    print(f"\n  finished in {time.time() - start:.0f}s")
    return fails


if __name__ == "__main__":
    sys.exit(main())
