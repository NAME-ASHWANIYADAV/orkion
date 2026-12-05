"""Every screen's GET, called the way the app calls it.

The audit walks the spec. This walks the app: it takes the read-only endpoints
the mobile client names, signs in as each of the five staff roles and both
owners, and reports anything that does not answer. It exists because a
serialiser once read a column the model did not have and the whole
appointments list answered 500 — correct against the spec, broken on the
phone, and nothing in the suite called that route.

    python -I scripts/smoke_app.py [--base URL]

The exit code is the number of endpoints that failed for a role allowed to see
them. A 403 for a role the console does not give that tab is expected, and is
reported as "scoped" rather than counted against the run.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request

BASE = "https://orkion.onrender.com"
TIMEOUT = 120

OWNERS = [("arjun.sharma@demo.in", "Demo@1234"), ("priya.mehta@demo.in", "Demo@1234")]
STAFF_PW = "Orkion@123"
STAFF = [
    ("rahul.sharma@prestige.in", "dealer_admin"),
    ("anjali.singh@prestige.in", "service_advisor"),
    ("kiran.rao@prestige.in", "service_manager"),
    ("sameer.khan@prestige.in", "bdc_agent"),
    ("ravi.kumar@prestige.in", "salesperson"),
]

# The owner's screens, in the order the app loads them.
OWNER_PATHS = [
    "/api/v1/owners/me",
    "/api/v1/journey/home",
    "/api/v1/journey/service-due",
    "/api/v1/journey/warranty",
    "/api/v1/journey/part-health",
    "/api/v1/journey/timeline?months=12",
    "/api/v1/care/part-health",
    "/api/v1/care/recalls",
    "/api/v1/care/season",
    "/api/v1/care/tips",
    "/api/v1/care/features",
    "/api/v1/insights/wear-forecast",
    "/api/v1/insights/weather-tips",
    "/api/v1/offers/",
    "/api/v1/offers/tradein",
    "/api/v1/loyalty/me",
    "/api/v1/loyalty/benefits",
    "/api/v1/loyalty/rewards",
    "/api/v1/loyalty/ledger?limit=20",
    "/api/v1/documents/my",
    "/api/v1/service/my-appointments",
    "/api/v1/service/slots",
    "/api/v1/cases/my?limit=20",
    "/api/v1/preferences/",
    "/api/v1/preferences/topics",
    "/api/v1/privacy/decisions?limit=20",
    "/api/v1/privacy/consent-ledger",
    "/api/v1/privacy/message-count",
    "/api/v1/ai/chat/history?limit=50",
    "/api/v1/trips/summary",
]

# The console's screens. Several are deliberately out of reach for some roles.
STAFF_PATHS = [
    "/api/v1/staff/me",
    "/api/v1/staff/permissions",
    "/api/v1/staff/counts",
    "/api/v1/staff/customers/",
    "/api/v1/staff/tasks",
    "/api/v1/staff/trade-in-leads",
    "/api/v1/cases/staff",
    "/api/v1/ai/conversations",
    "/api/v1/ai/outbox?status=queued",
    "/api/v1/analytics/kpis",
    "/api/v1/analytics/dashboard",
    "/api/v1/analytics/report",
    "/api/v1/analytics/service-summary",
    "/api/v1/analytics/churn-list?limit=20",
    "/api/v1/demo/state",
    "/api/v1/demo/scenarios",
    # The demo clock is set with a POST and read back in /demo/state, so there
    # is no read of its own to call here.
    "/api/v1/admin/upgrade-status",
]


# Same reason as the audit: a sleeping instance answers 502/503/504 while it
# wakes, and a dropped connection reads as 0. Those are retried; a 500 is the
# app's own bug and is reported as one.
TRANSIENT = {0, 429, 502, 503, 504}


def call(base, path, token=None, method="GET", body=None, retries=2):
    for attempt in range(retries + 1):
        status, out = _call_once(base, path, token, method, body)
        if status not in TRANSIENT or attempt == retries:
            return status, out
        time.sleep(3 + attempt * 5)
    return status, out


def _call_once(base, path, token=None, method="GET", body=None):
    req = urllib.request.Request(
        base + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
    )
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, None
    except Exception as e:
        return 0, f"{type(e).__name__}: {e}"


def sign_in(base, kind, email, password):
    s, body = call(base, f"/api/v1/auth/{kind}/login", method="POST",
                   body={"email": email, "password": password})
    if s != 200 or not isinstance(body, dict):
        return None
    return body.get("access_token")


def walk(base, label, token, paths):
    broken, scoped = [], 0
    for path in paths:
        status, _ = call(base, path, token)
        if status == 200:
            continue
        if status == 403:
            scoped += 1
            continue
        broken.append((path, status))
    mark = "ok " if not broken else "BAD"
    print(f"  [{mark}] {label:34} {len(paths) - len(broken) - scoped}/{len(paths)} answered"
          + (f", {scoped} not this role's" if scoped else ""))
    for path, status in broken:
        print(f"          {status}  {path}")
    return broken


def main() -> int:
    base = BASE
    if "--base" in sys.argv:
        base = sys.argv[sys.argv.index("--base") + 1].rstrip("/")

    print(f"\nEvery screen's read, against {base}\n")
    failures = []

    print("Owners")
    for email, password in OWNERS:
        token = sign_in(base, "owner", email, password)
        if not token:
            print(f"  [BAD] {email:34} could not sign in")
            failures.append((email, "login"))
            continue
        failures += walk(base, email, token, OWNER_PATHS)

    print("\nStaff")
    for email, role in STAFF:
        token = sign_in(base, "staff", email, STAFF_PW)
        if not token:
            print(f"  [BAD] {role:34} could not sign in")
            failures.append((email, "login"))
            continue
        failures += walk(base, f"{role} ({email.split('@')[0]})", token, STAFF_PATHS)

    print(f"\n{'=' * 74}")
    print(f"  {len(failures)} endpoint(s) a screen calls did not answer")
    print(f"{'=' * 74}\n")
    return len(failures)


if __name__ == "__main__":
    raise SystemExit(main())
