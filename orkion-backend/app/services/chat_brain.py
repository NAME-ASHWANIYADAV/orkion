"""The chat brain: what the owner asked, what their own records say, and
whether a person is needed.

The audit's findings about the chat were all the same bug wearing three hats:
the chat never read the owner's records, so it had nothing to say; having
nothing to say, it fell back on a template; and because the template answered
nothing, every message looked unresolved and became a HIGH-priority hand-off —
"Hello" included.

So this module does three separate jobs and keeps them separate:

* `classify()` reads the message. Keyword and heuristic only, no model call, so
  a greeting is a greeting in a tenth of a millisecond and never a complaint.
  Owners here write Hindi-English, so "kab service hai" and "kitna kharcha"
  are first-class inputs, not noise.
* `answer()` answers from the owner's OWN rows — the service schedule, the
  warranty position, the glovebox, the last bill — and returns every number it
  used in `citations`, with where it came from. `validate()` then refuses any
  reply carrying a number the citations do not account for, so the chat cannot
  invent a date or a price. When it fails, `TEMPLATES` answers instead and the
  chat stays alive.
* `should_hand_off()` decides on a person, and only for the spec's three
  reasons: the owner asked for one, we could not answer from the records, or
  the owner sounds upset. An answered question stays answered.
"""
from __future__ import annotations

import inspect
import os
import re
from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.document import Document
from app.models.service import RepairOrder
from app.services.journey import compute_warranty
from app.services.service_due import (
    SERVICE_INTERVAL_DAYS,
    SERVICE_INTERVAL_KM,
    daily_km,
    odometer_estimate,
)

INTENTS = ("service", "documents", "warranty", "price", "complaint", "greeting", "other")

# Below this, we could not answer from the owner's records and a person should
# take it. Above it, the answer stands on its own and nobody is paged.
LOW_CONFIDENCE = 0.45

MONTHS = (
    "", "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)

DOC_LABELS = {
    "registration": "registration certificate",
    "insurance": "insurance",
    "puc": "PUC certificate",
    "warranty_card": "warranty card",
    "fastag": "FASTag",
    "other": "document",
}


# ─────────────────────────────────────────────────────────────── the fallbacks

# One per intent, used when the records cannot be read or the language model is
# unavailable. Deliberately free of dates, prices and distances: a fallback that
# guesses a number is worse than one that admits it does not know.
TEMPLATES: dict[str, str] = {
    "service": (
        "I could not open your service schedule just now. Your advisor can confirm "
        "the next date and the reading on your car — would you like me to ask them?"
    ),
    "documents": (
        "I could not open your glovebox just now. Your advisor can check which papers "
        "are on file and when each one runs out."
    ),
    "warranty": (
        "I could not read your warranty position just now. Your advisor can tell you "
        "exactly what is still covered and until when."
    ),
    "price": (
        "I do not have a price for that on file. I will ask the workshop for a quote "
        "and come back to you with it."
    ),
    "complaint": (
        "I am sorry this has happened. I have written it down exactly as you put it, "
        "and an advisor will pick it up with you."
    ),
    "greeting": (
        "Hello! I can help with your next service, your documents, what your warranty "
        "still covers, and what a job is likely to cost. What would you like to look at?"
    ),
    "other": (
        "I am not sure that is something I hold. I can pass it to an advisor who can "
        "look into it properly."
    ),
}


# ─────────────────────────────────────────────────────────────── classification

# Single words are matched against the message's word list; anything with a
# space is matched as a phrase. Hindi-English is listed alongside the English.
_KEYWORDS: dict[str, tuple[str, ...]] = {
    "service": (
        "service", "servicing", "servis", "seva", "maintenance", "serviced",
        "oil", "oiling", "checkup", "check-up", "due", "interval", "odometer",
        "next service", "service kab", "service due", "oil change",
        "general service", "paid service", "free service", "running service",
    ),
    "documents": (
        "document", "documents", "papers", "paper", "insurance", "policy",
        "puc", "pollution", "registration", "rc", "fastag", "kagaz", "kaagaz",
        "kaagzat", "bima", "expiry", "expire", "expired", "expires", "renew",
        "renewal", "glovebox", "certificate", "insurance kab", "rc book",
        "puc certificate",
    ),
    "warranty": (
        "warranty", "warrantee", "waranty", "guarantee", "guaranty", "covered",
        "cover", "coverage", "extended warranty", "warranty kab", "under warranty",
        "claim",
    ),
    "price": (
        "price", "cost", "costs", "charge", "charges", "quote", "quotation",
        "estimate", "bill", "billing", "amount", "rate", "fees", "fee",
        "kitna", "kitne", "kitni", "daam", "paisa", "paise", "rupay", "rupaye",
        "kharcha", "kharch", "how much", "how many rupees", "what will it cost",
        "last bill",
    ),
    "complaint": (
        "problem", "issue", "complaint", "shikayat", "shikayatein", "kharab",
        "kharaab", "broken", "noise", "sound", "leak", "leaking", "leakage",
        "vibration", "smoke", "overheating", "stuck", "faulty", "defect",
        "damage", "damaged", "scratch", "dent", "not working", "nahi chal",
        "nahi ho", "band ho", "ho gaya kharab", "still not fixed",
        "came back", "again problem", "poor service", "bad service", "rattle",
    ),
}

# Order used only to break a tie between intents with the same number of hits.
_TIE_ORDER = ("complaint", "price", "service", "warranty", "documents")

# "When?" on its own. These belong to no topic — "warranty kab tak hai" is a
# warranty question, not a service one — so they only decide the intent when the
# message names no topic at all, where an owner asking "kab?" means the service.
_WHEN = ("when", "kab", "kab tak", "kab hai", "kitne din", "how long", "how many days")

_GREETINGS = (
    "hello", "hi", "hii", "hiii", "hey", "heya", "yo", "namaste", "namaskar",
    "hola", "salaam", "salam", "greetings", "morning", "afternoon", "evening",
    "thanks", "thank", "thankyou", "ok", "okay", "theek", "thik", "accha",
    "good morning", "good afternoon", "good evening", "thank you", "kaise ho",
    "kya haal", "how are you", "theek hai", "thik hai",
)

_WANTS_PERSON = (
    "human", "advisor", "adviser", "agent", "manager", "representative",
    "someone", "somebody", "person", "staff", "talk to", "speak to",
    "speak with", "talk with", "real person", "customer care", "call me",
    "call back", "callback", "phone me", "connect me", "put me through",
    "baat karni", "baat karna", "baat karo", "baat kara", "kisi se baat",
    "insaan se", "bandhe se", "advisor se",
)

_UPSET = (
    "angry", "furious", "worst", "terrible", "awful", "horrible", "useless",
    "rubbish", "ridiculous", "unacceptable", "disgusted", "disgusting",
    "pathetic", "cheated", "cheating", "fraud", "fed up", "frustrated",
    "frustrating", "disappointed", "disappointing", "shame", "shameful",
    "bekar", "bakwas", "ghatiya", "pareshan", "pareshaan", "tang",
    "third time", "fourth time", "again and again", "still not", "not fixed",
    "no one", "nobody called", "nobody has", "waste of", "never again",
    "last warning", "legal action", "consumer court",
)

_WORD_RE = re.compile(r"[a-z0-9']+")


def _words(text: str) -> set[str]:
    return set(_WORD_RE.findall(text))


def _count(entries: tuple[str, ...], text: str, words: set[str]) -> int:
    """How many of these keywords the message carries."""
    hits = 0
    for entry in entries:
        if " " in entry or "-" in entry:
            if entry in text:
                hits += 1
        elif entry in words:
            hits += 1
    return hits


def _shouty(raw: str) -> bool:
    """Two or more words in capitals reads as raised voice."""
    caps = [w for w in re.findall(r"[A-Za-z]{4,}", raw) if w.isupper()]
    return len(caps) >= 2


def classify(text: str) -> dict:
    """What the owner is asking, how they sound, and whether they want a person.

    Heuristics, not a model: the chat must classify before it does anything else,
    and a greeting that waits on a network call is a greeting that feels broken.
    """
    raw = text or ""
    lowered = raw.lower().strip()
    words = _words(lowered)

    wants_person = _count(_WANTS_PERSON, lowered, words) > 0

    upset = _count(_UPSET, lowered, words) > 0 or "!!" in raw or _shouty(raw)
    tone = "upset" if upset else "calm"

    scores = {name: _count(entries, lowered, words) for name, entries in _KEYWORDS.items()}
    best = max(scores.values()) if scores else 0

    if best == 0 and _count(_WHEN, lowered, words):
        scores["service"] = 1
        best = 1

    greeting_hits = _count(_GREETINGS, lowered, words)
    # A greeting is a greeting only while it carries nothing else. "Hi" is a
    # greeting; "hi, my brakes are making a noise" is a complaint that happens
    # to open politely. Either way a greeting is never a complaint.
    if greeting_hits and best == 0:
        return {
            "intent": "greeting",
            "tone": "calm" if not upset else "upset",
            "confidence": 0.95 if len(words) <= 6 else 0.8,
            "wants_person": wants_person,
        }

    if best == 0:
        return {
            "intent": "other",
            "tone": tone,
            "confidence": 0.2,
            "wants_person": wants_person,
        }

    winners = [name for name, score in scores.items() if score == best]
    intent = min(winners, key=lambda name: _TIE_ORDER.index(name))

    confidence = min(0.55 + 0.15 * (best - 1), 0.95)
    if len(winners) > 1:
        confidence -= 0.1

    return {
        "intent": intent,
        "tone": tone,
        "confidence": round(max(confidence, 0.3), 2),
        "wants_person": wants_person,
    }


# ──────────────────────────────────────────────────────────────── the validator

_NUMBER_RE = re.compile(r"\d+(?:[.,]\d+)*")


def _number_tokens(text: str) -> list[str]:
    """Every number in a piece of text, normalised so 8,450 and 8450 match, and
    so a zero-padded day matches a plain one."""
    tokens: list[str] = []
    for match in _NUMBER_RE.finditer(text or ""):
        raw = match.group(0).replace(",", "")
        if "." in raw:
            raw = raw.rstrip("0").rstrip(".") or "0"
        try:
            tokens.append(str(int(raw)) if "." not in raw else raw)
        except ValueError:
            tokens.append(raw)
    return tokens


def validate(reply: str, citations: list[dict]) -> bool:
    """True only when every number in the reply is accounted for by a citation.

    This is the guard the audit asked for: a reply that states a service date or
    a bill the records do not support never reaches the owner.
    """
    allowed: set[str] = set()
    for citation in citations or []:
        for field in ("value", "label", "source"):
            allowed.update(_number_tokens(str(citation.get(field) or "")))
    return all(token in allowed for token in _number_tokens(reply))


# ───────────────────────────────────────────────────────────────── small helpers


def _fmt_date(value: date) -> str:
    """Dates are written without zero padding so their digits match a citation's."""
    return f"{value.day} {MONTHS[value.month]} {value.year}"


def _fmt_range(start: date, end: date) -> tuple[str, str]:
    """The two halves of "due between X and Y", kept as short as is unambiguous."""
    right = _fmt_date(end)
    if start.year == end.year and start.month == end.month:
        return str(start.day), right
    if start.year == end.year:
        return f"{start.day} {MONTHS[start.month]}", right
    return _fmt_date(start), right


def _n(value: Any) -> str:
    try:
        return f"{int(round(float(value))):,}"
    except (TypeError, ValueError):
        return str(value)


def _as_date(value: Any) -> date | None:
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def _stored_odometer(vehicle, twin) -> int:
    """The reading we can name without touching the database."""
    if twin is not None and twin.estimated_odometer_km:
        return int(twin.estimated_odometer_km)
    if vehicle is not None:
        return int(getattr(vehicle, "odometer_at_delivery", 0) or 0)
    return 0


async def _odometer_now(db: AsyncSession, *, vehicle, twin, today: date) -> int:
    """Today's reading, from the one service that projects it."""
    if vehicle is None:
        return _stored_odometer(vehicle, twin)
    try:
        return int(await odometer_estimate(db, vehicle=vehicle, twin=twin, today=today))
    except Exception:
        return _stored_odometer(vehicle, twin)


def _citation(label: str, value: str, source: str) -> dict:
    return {"label": label, "value": value, "source": source}


# ─────────────────────────────────────────────── the service-due tool, adapted

async def _invoke(fn, pool: dict) -> Any:
    """Call a tool by matching its parameter names against what we hold.

    `app.services.service_due` is owned elsewhere, so this binds to it by name
    rather than by a signature we guessed, and awaits it if it is async.
    """
    bound: dict[str, Any] = {}
    for name, param in inspect.signature(fn).parameters.items():
        if param.kind in (param.VAR_POSITIONAL, param.VAR_KEYWORD):
            continue
        if name in pool:
            bound[name] = pool[name]
        elif param.default is param.empty:
            raise TypeError(f"service_due wants an argument we do not hold: {name}")
    result = fn(**bound)
    if inspect.isawaitable(result):
        result = await result
    return result


def _pick(data: dict, *names: str) -> Any:
    for name in names:
        if name in data and data[name] is not None:
            return data[name]
    return None


def _normalise_service_due(raw: Any) -> dict | None:
    """Reduce whatever the service-due tool returns to the four facts a reply needs."""
    if not isinstance(raw, dict):
        return None

    window = _pick(raw, "window", "estimated", "due_window", "date_range", "estimated_due")
    start = end = None
    if isinstance(window, dict):
        start = _as_date(_pick(window, "from", "start", "low", "date_from"))
        end = _as_date(_pick(window, "to", "end", "high", "date_to"))
    if start is None:
        start = _as_date(_pick(raw, "due_from", "date_from", "from", "due_date_from"))
    if end is None:
        end = _as_date(_pick(raw, "due_to", "date_to", "to", "due_date_to"))
    if start is None and end is None:
        single = _as_date(_pick(raw, "due_date", "next_service_due_date"))
        start = end = single

    due_km = _pick(raw, "due_km", "next_service_due_km", "due_at_km", "km_due", "service_due_km")
    odometer = _pick(raw, "odometer_km", "estimated_odometer_km", "current_odometer_km", "odometer")
    trigger = _pick(raw, "limit", "trigger", "due_by", "limited_by", "service_trigger")
    km_remaining = _pick(raw, "km_remaining", "km_left", "km_to_service")

    if start is None and due_km is None:
        return None
    return {
        "from": start,
        "to": end or start,
        "due_km": int(due_km) if due_km is not None else None,
        "odometer_km": int(odometer) if odometer is not None else None,
        "km_remaining": int(km_remaining) if km_remaining is not None else None,
        "trigger": trigger,
        "overdue": bool(raw.get("overdue")),
        "booked": raw.get("booked"),
        "rule_ids": list(raw.get("rule_ids") or []),
        "source": "service_due",
    }


def _local_service_due(vehicle, twin, today: date) -> dict:
    """The same schedule arithmetic, for when the shared tool cannot answer.

    A range, never a single date: the distance half of the schedule is an
    estimate of how this owner drives, and an estimate shown as one date reads
    as a promise.
    """
    odometer = _stored_odometer(vehicle, twin)
    daily = daily_km(vehicle, twin)

    due_km = twin.next_service_due_km if twin is not None else None
    if not due_km:
        due_km = odometer - (odometer % SERVICE_INTERVAL_KM) + SERVICE_INTERVAL_KM
    km_left = max(int(due_km) - odometer, 0)
    days_by_km = km_left / daily if daily > 0 else None

    due_by_time = twin.next_service_due_date if twin is not None else None
    if not due_by_time and twin is not None and twin.last_service_date:
        due_by_time = twin.last_service_date + timedelta(days=SERVICE_INTERVAL_DAYS)
    days_by_time = (due_by_time - today).days if due_by_time else None

    candidates = [d for d in (days_by_km, days_by_time) if d is not None]
    days_out = max(min(candidates), 0) if candidates else 0.0

    trigger = None
    if days_by_km is not None and days_by_time is not None:
        trigger = "distance" if days_by_km <= days_by_time else "time"
    elif days_by_km is not None:
        trigger = "distance"
    elif days_by_time is not None:
        trigger = "time"

    return {
        "from": today + timedelta(days=int(days_out * 0.8)),
        "to": today + timedelta(days=int(days_out * 1.2) + 3),
        "due_km": int(due_km),
        "odometer_km": odometer,
        "km_remaining": km_left,
        "trigger": trigger,
        "overdue": km_left <= 0 or (days_by_time is not None and days_by_time <= 0),
        "booked": None,
        "rule_ids": [f"service.due_by_{trigger}"] if trigger else [],
        "source": "local",
    }


async def _service_due_facts(
    db: AsyncSession, *, customer, vehicle, twin, today: date
) -> dict:
    """The shared answer to "when is my next service?", in the shape a reply needs.

    `app.services.service_due.service_due()` is the one place that answers it, so
    chat says the same thing as Home and the console. It is bound by parameter
    name and its result read by key, so a change there cannot silently give the
    owner a wrong date — at worst the chat drops to the same arithmetic locally.
    """
    try:
        from app.services.service_due import service_due as tool
    except Exception:
        tool = None

    if tool is not None:
        pool = {
            "db": db,
            "session": db,
            "customer": customer,
            "customer_id": getattr(customer, "id", None),
            "vehicle": vehicle,
            "vehicle_id": getattr(vehicle, "id", None),
            "twin": twin,
            "today": today,
            "tenant_id": getattr(customer, "tenant_id", None),
            "odometer_km": _stored_odometer(vehicle, twin),
        }
        try:
            normalised = _normalise_service_due(await _invoke(tool, pool))
            if normalised:
                if normalised["odometer_km"] is None:
                    normalised["odometer_km"] = await _odometer_now(
                        db, vehicle=vehicle, twin=twin, today=today
                    )
                return normalised
        except Exception:
            pass

    return _local_service_due(vehicle, twin, today)


# ──────────────────────────────────────────────────────────── the four answers


async def _answer_service(db, *, customer, vehicle, twin, today) -> dict:
    if vehicle is None and twin is None:
        return {
            "reply": TEMPLATES["service"],
            "citations": [],
            "confidence": 0.3,
            "rule_ids": ["chat.no_record"],
        }

    facts = await _service_due_facts(db, customer=customer, vehicle=vehicle, twin=twin, today=today)
    odometer = facts["odometer_km"] or 0
    citations: list[dict] = []
    rule_ids = ["chat.answered_from_records", "chat.intent_service"]
    rule_ids.extend(rid for rid in facts.get("rule_ids") or [] if rid not in rule_ids)

    parts: list[str] = []

    interval_source = (
        "Your service schedule — one year or 10,000 km after your last visit, "
        "at the rate you are driving now"
    )
    odometer_citation = _citation(
        "Odometer now",
        f"{_n(odometer)} km",
        "Estimated from your driving since your last workshop visit",
    )

    if facts.get("overdue"):
        past = abs(facts.get("km_remaining") or 0)
        when = facts["from"] or today
        parts.append(f"Your service is overdue — it fell due around {_fmt_date(when)}.")
        citations.append(_citation("Service fell due", _fmt_date(when), interval_source))
        if past:
            parts.append(
                f"You are at {_n(odometer)} km, about {_n(past)} km past the interval."
            )
            citations.append(odometer_citation)
            citations.append(
                _citation(
                    "Distance past the interval",
                    f"{_n(past)} km",
                    "Your current reading less the next service milestone",
                )
            )
        else:
            parts.append(f"You are at {_n(odometer)} km now.")
            citations.append(odometer_citation)
    else:
        if facts["from"] and facts["to"]:
            left, right = _fmt_range(facts["from"], facts["to"])
            head = f"Your next service is due between {left} and {right}"
            citations.append(
                _citation(
                    "Next service window",
                    f"{_fmt_date(facts['from'])} – {_fmt_date(facts['to'])}",
                    interval_source,
                )
            )
            if facts["due_km"]:
                head += f", or at {_n(facts['due_km'])} km — whichever comes first."
                citations.append(
                    _citation(
                        "Next service distance",
                        f"{_n(facts['due_km'])} km",
                        "The next service milestone on your car's odometer",
                    )
                )
            else:
                head += "."
            parts.append(head)
        elif facts["due_km"]:
            parts.append(f"Your next service is due at {_n(facts['due_km'])} km.")
            citations.append(
                _citation(
                    "Next service distance",
                    f"{_n(facts['due_km'])} km",
                    "The next service milestone on your car's odometer",
                )
            )

        parts.append(f"You are at {_n(odometer)} km now.")
        citations.append(odometer_citation)

        if facts["trigger"] == "distance":
            parts.append("Distance is what gets there first at the way you are driving.")
        elif facts["trigger"] == "time":
            parts.append("Time is what gets there first at the way you are driving.")

    booked = facts.get("booked")
    if isinstance(booked, dict) and booked.get("date"):
        slot_date = _as_date(booked["date"])
        at = f" at {booked['time']}" if booked.get("time") else ""
        if slot_date:
            parts.append(f"You already have it booked for {_fmt_date(slot_date)}{at}.")
            citations.append(
                _citation(
                    "Booking already made",
                    f"{_fmt_date(slot_date)}{at}",
                    "The booking on your car in the workshop diary",
                )
            )

    return {
        "reply": " ".join(parts),
        "citations": citations,
        "confidence": 0.9 if facts["source"] == "service_due" else 0.85,
        "rule_ids": rule_ids,
    }


async def _answer_warranty(db, *, vehicle, twin, today) -> dict:
    if vehicle is None:
        return {
            "reply": TEMPLATES["warranty"],
            "citations": [],
            "confidence": 0.3,
            "rule_ids": ["chat.no_record"],
        }

    odometer = await _odometer_now(db, vehicle=vehicle, twin=twin, today=today)
    position = compute_warranty(vehicle, odometer_km=odometer, today=today)
    expiry = _as_date(position.get("expiry_date"))
    limit_km = position.get("distance_limit_km")
    km_left = position.get("km_remaining")
    days_left = position.get("days_remaining")
    limited_by = position.get("limited_by")

    if expiry is None and limit_km is None:
        return {
            "reply": (
                "I do not have a warranty end date or distance limit on file for your car. "
                "Your advisor can confirm both from the warranty card."
            ),
            "citations": [],
            "confidence": 0.35,
            "rule_ids": ["chat.no_record"],
        }

    citations: list[dict] = []
    rule_ids = ["chat.answered_from_records", "chat.intent_warranty"]
    parts: list[str] = []

    if expiry is not None and days_left is not None and days_left <= 0:
        parts.append(f"Your warranty ended on {_fmt_date(expiry)}, {_n(abs(days_left))} days ago.")
        citations.append(
            _citation("Warranty end date", _fmt_date(expiry), "The warranty card on your car's file")
        )
        citations.append(
            _citation(
                "Days since it ended",
                f"{_n(abs(days_left))} days",
                "Counted from the warranty end date to today",
            )
        )
        rule_ids.append("warranty.near_expiry")
        return {
            "reply": " ".join(parts),
            "citations": citations,
            "confidence": 0.9,
            "rule_ids": rule_ids,
        }

    if expiry is not None and days_left is not None:
        parts.append(
            f"Your warranty runs to {_fmt_date(expiry)}, which is {_n(days_left)} days away."
        )
        citations.append(
            _citation("Warranty end date", _fmt_date(expiry), "The warranty card on your car's file")
        )
        citations.append(
            _citation(
                "Days of cover left",
                f"{_n(days_left)} days",
                "Counted from today to the warranty end date",
            )
        )

    if limit_km and km_left is not None:
        if km_left > 0:
            parts.append(
                f"It also ends at {_n(limit_km)} km, and you are at {_n(odometer)} km — "
                f"about {_n(km_left)} km of cover left."
            )
            citations.append(
                _citation(
                    "Distance of cover left",
                    f"{_n(km_left)} km",
                    "The distance limit less your current reading",
                )
            )
        else:
            # Past the distance limit but still inside the dates: the cover is
            # already over, and saying "minus 3,000 km left" would read as cover.
            parts.append(
                f"On distance it is already past, though: the limit is {_n(limit_km)} km "
                f"and you are at {_n(odometer)} km."
            )
        citations.extend(
            [
                _citation(
                    "Warranty distance limit",
                    f"{_n(limit_km)} km",
                    "The distance limit on your warranty card",
                ),
                _citation(
                    "Odometer now",
                    f"{_n(odometer)} km",
                    "Estimated from your driving since your last workshop visit",
                ),
            ]
        )

    if limited_by == "distance":
        parts.append("At the way you are driving, the distance limit is what will end it first.")
    elif limited_by == "time":
        parts.append("At the way you are driving, the date is what will end it first.")

    if days_left is not None and 0 < days_left <= 60:
        rule_ids.append("warranty.near_expiry")

    return {
        "reply": " ".join(parts),
        "citations": citations,
        "confidence": 0.9,
        "rule_ids": rule_ids,
    }


async def _answer_documents(db, *, customer, vehicle, today) -> dict:
    query = select(Document).where(Document.customer_id == customer.id)
    if vehicle is not None:
        query = query.where(
            (Document.vehicle_id == vehicle.id) | (Document.vehicle_id.is_(None))
        )
    rows = list((await db.execute(query)).scalars())

    if not rows:
        return {
            "reply": (
                "I do not have any documents on file for your car yet. You can add your "
                "registration, insurance and PUC to the glovebox and I will keep an eye on "
                "the renewal dates."
            ),
            "citations": [],
            "confidence": 0.5,
            "rule_ids": ["chat.no_record", "chat.intent_documents"],
        }

    def _label(row) -> str:
        key = row.doc_type.value if hasattr(row.doc_type, "value") else str(row.doc_type)
        return DOC_LABELS.get(key, key.replace("_", " "))

    dated = sorted([r for r in rows if r.expires_at], key=lambda r: r.expires_at)
    citations: list[dict] = []
    rule_ids = ["chat.answered_from_records", "chat.intent_documents"]
    parts: list[str] = []

    if not dated:
        names = ", ".join(sorted({_label(r) for r in rows}))
        return {
            "reply": (
                f"Your glovebox holds your {names}. None of them carries a renewal date, "
                "so your advisor can fill those in at your next visit."
            ),
            "citations": [
                _citation("Documents on file", names, "Your glovebox in the ORKION app")
            ],
            "confidence": 0.7,
            "rule_ids": rule_ids,
        }

    nearest = dated[0]
    days = (nearest.expires_at - today).days
    label = _label(nearest)
    if days < 0:
        parts.append(
            f"Your {label} expired on {_fmt_date(nearest.expires_at)}, "
            f"{_n(abs(days))} days ago — that one needs renewing first."
        )
        citations.append(
            _citation(
                f"{label.capitalize()} expiry",
                _fmt_date(nearest.expires_at),
                "The expiry date stored on that document in your glovebox",
            )
        )
        citations.append(
            _citation(
                "Days since it expired",
                f"{_n(abs(days))} days",
                "Counted from the expiry date to today",
            )
        )
    else:
        parts.append(
            f"Your {label} runs to {_fmt_date(nearest.expires_at)}, "
            f"which is {_n(days)} days from now."
        )
        citations.append(
            _citation(
                f"{label.capitalize()} expiry",
                _fmt_date(nearest.expires_at),
                "The expiry date stored on that document in your glovebox",
            )
        )
        citations.append(
            _citation(
                "Days until it expires",
                f"{_n(days)} days",
                "Counted from today to the expiry date",
            )
        )

    following = dated[1] if len(dated) > 1 else None
    if following is not None:
        parts.append(
            f"After that your {_label(following)} is up on {_fmt_date(following.expires_at)}."
        )
        citations.append(
            _citation(
                f"{_label(following).capitalize()} expiry",
                _fmt_date(following.expires_at),
                "The expiry date stored on that document in your glovebox",
            )
        )

    return {
        "reply": " ".join(parts),
        "citations": citations,
        "confidence": 0.88,
        "rule_ids": rule_ids,
    }


async def _answer_price(db, *, vehicle) -> dict:
    row = None
    if vehicle is not None:
        row = (
            await db.execute(
                select(RepairOrder)
                .where(RepairOrder.vehicle_id == vehicle.id)
                .where(RepairOrder.total_amount.is_not(None))
                .order_by(RepairOrder.close_date.desc().nullslast(), RepairOrder.open_date.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

    if row is None or not row.total_amount:
        return {
            "reply": TEMPLATES["price"],
            "citations": [],
            "confidence": 0.4,
            "rule_ids": ["chat.no_record", "chat.intent_price"],
        }

    when = row.close_date or row.open_date
    service_type = row.service_type.value if hasattr(row.service_type, "value") else str(row.service_type)
    amount = f"₹{_n(row.total_amount)}"
    when_words = f" on {_fmt_date(when)}" if when else ""

    reply = (
        f"Your last bill was {amount}{when_words}, for a {service_type} job. "
        "Prices move with what the car actually needs, so I will ask the workshop for a "
        "written quote before anything is booked."
    )
    citations = [
        _citation(
            "Last bill",
            amount,
            f"Repair order {row.ro_number} on your car's service history",
        )
    ]
    if when:
        citations.append(
            _citation("Date of that bill", _fmt_date(when), f"Repair order {row.ro_number}")
        )

    return {
        "reply": reply,
        "citations": citations,
        "confidence": 0.8,
        "rule_ids": ["chat.answered_from_records", "chat.intent_price"],
    }


async def _answer_in_words(intent: str, question: str, owner_name: str | None) -> dict:
    """For a greeting, a complaint or something we do not hold, there is no number
    to look up — only wording. The language model writes it; the validator makes
    sure it did not invent a date or a price on the way; `TEMPLATES` covers it
    going away entirely."""
    fallback = {
        "reply": TEMPLATES.get(intent, TEMPLATES["other"]),
        "citations": [],
        "confidence": 0.95 if intent == "greeting" else (0.35 if intent == "complaint" else 0.25),
        "rule_ids": ["chat.template_reply", f"chat.intent_{intent}"],
    }

    # The greeting template names what the assistant can actually do, which is
    # better than anything a model will write without the records in hand. And
    # with no API key the gateway answers with a fixed generic line — the very
    # "generic line" the audit flagged — so the templates win there too.
    if intent == "greeting" or not os.getenv("ANTHROPIC_API_KEY"):
        return fallback

    try:
        from app.ai.llm_gateway import complete as llm_complete
    except Exception:
        return fallback

    system = (
        "You are the ORKION assistant inside an Indian car owner's app. Reply in at most "
        "three short sentences, warm and plain. NEVER state a date, a price, a distance or "
        "any other number — you do not have the owner's records in front of you. "
        "If they are reporting a fault, say it has been noted and an advisor will pick it up."
    )
    if owner_name:
        system += f" The owner's name is {owner_name}."

    try:
        reply = (await llm_complete(system=system, user=question, max_tokens=200) or "").strip()
    except Exception:
        return fallback

    if not reply or not validate(reply, []):
        return fallback

    return {
        "reply": reply,
        "citations": [],
        "confidence": fallback["confidence"],
        "rule_ids": ["chat.model_reply", f"chat.intent_{intent}"],
    }


async def answer(
    db: AsyncSession,
    *,
    customer,
    vehicle,
    twin,
    question: str,
    intent: str,
    today: date,
) -> dict:
    """Answer from the owner's own rows, and show the working.

    Returns `reply`, the `citations` behind every number in it, a retrieval
    `confidence` that `should_hand_off` reads, and the `rule_ids` for the
    reason log.
    """
    owner_name = None
    account = getattr(customer, "owner_account", None)
    if account is not None:
        owner_name = getattr(account, "full_name", None)

    try:
        if intent == "service":
            result = await _answer_service(
                db, customer=customer, vehicle=vehicle, twin=twin, today=today
            )
        elif intent == "warranty":
            result = await _answer_warranty(db, vehicle=vehicle, twin=twin, today=today)
        elif intent == "documents":
            result = await _answer_documents(db, customer=customer, vehicle=vehicle, today=today)
        elif intent == "price":
            result = await _answer_price(db, vehicle=vehicle)
        else:
            result = await _answer_in_words(intent, question, owner_name)
    except Exception:
        # A chat that raises is a chat that is down. Fall back and hand off.
        return {
            "reply": TEMPLATES.get(intent, TEMPLATES["other"]),
            "citations": [],
            "confidence": 0.2,
            "rule_ids": ["chat.lookup_failed", f"chat.intent_{intent}"],
        }

    # The last gate: a number with nothing behind it never goes out.
    if not validate(result["reply"], result["citations"]):
        return {
            "reply": TEMPLATES.get(intent, TEMPLATES["other"]),
            "citations": [],
            "confidence": 0.3,
            "rule_ids": ["chat.citation_check_failed", f"chat.intent_{intent}"],
        }

    return result


# ──────────────────────────────────────────────────────────────────── hand-off


def should_hand_off(classification: dict, retrieval_confidence: float) -> tuple[bool, str]:
    """A person, and only for the three reasons the spec allows.

    The audit found "Hello" and already-answered questions becoming HIGH-priority
    hand-offs. Nothing else here can produce one: not a keyword, not a fault
    report that we answered, not a long message.
    """
    if classification.get("wants_person"):
        return True, "The owner asked to speak to a person."

    if classification.get("intent") == "greeting":
        return False, "A greeting — answered in the chat, nobody paged."

    if classification.get("tone") == "upset":
        return True, "The owner sounds upset, so a person should take this."

    if (retrieval_confidence or 0.0) < LOW_CONFIDENCE:
        return True, "We could not answer this from the owner's own records."

    return False, "Answered from the owner's own records."


def priority_for(classification: dict) -> str:
    """Priority on the staff task comes from tone, not from the fact of a hand-off."""
    if classification.get("tone") == "upset":
        return "high"
    if classification.get("intent") == "complaint":
        return "normal"
    return "normal"
