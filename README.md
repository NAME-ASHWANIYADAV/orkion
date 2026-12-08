# ORKION

**An AI-powered post-purchase ownership ecosystem for automotive retail.**

Tek-Qubit Hackathon — Theme 3, Problem Statement 4: *Post-Purchase Loyalty Journey Orchestrator*

| | |
|---|---|
| **Team name** | **GreenByte** |
| **Team leader** | **Arpita** |
| **Team member** | **Yukta Yadav** |
| Live API | `https://orkion.onrender.com` (FastAPI + PostgreSQL on Render) |
| Mobile app | Android APK, built with Expo SDK 51 / EAS |
| Repository | `https://github.com/NAME-ASHWANIYADAV/orkion` |

---

## 1. The problem, in one paragraph

A dealership's relationship with a customer is strongest on delivery day and decays from there. Service reminders arrive as the same SMS blast whether a car has done 2,000 km or 20,000. Warranty expires silently. A complaint and a trade-in enquiry live in two different systems that never meet. The result is a customer who is contacted too often about the wrong things and not at all about the right ones — and who, three years later, buys their next car somewhere else.

ORKION treats the ownership period as a single orchestrated journey rather than a series of disconnected campaigns. Every vehicle gets a **digital twin**; six specialist AI agents propose actions against that twin; one policy engine decides which actions are allowed to reach the owner; and everything the system does is explainable to both the owner and the dealer.

## 2. What makes it different

**It predicts instead of reminding.** Service due dates come from a per-vehicle driving pace derived from real odometer readings, not a fixed 10,000 km interval. Part health (brake pads, tyres, battery, coolant) is tracked against wear limits with its own projection. A monsoon check is offered because the owner's city is entering monsoon, not because it is June somewhere.

**It decides, then justifies.** Nothing reaches an owner without passing the policy engine: consent purpose, channel preference, quiet hours, fatigue caps, and a holdout group for honest measurement. Every decision writes a reason log, and the owner can tap **Why?** on anything the app shows them and read the actual rules that fired.

**Six agents, one supervisor.** Service, Sales, Offers, Support, Documents and Care each propose independently against the twin. The supervisor ranks the proposals, drops what policy refuses, and queues what survives. A dispatcher re-evaluates the gate at send time — a message written at noon and caught by quiet hours at 21:00 waits rather than going out.

**Measurable, not just demonstrable.** A KPI engine computes retention, repeat-service rate, lapsed-customer counts measured against each owner's own service window, NPS proxy, and offer conversion — with a deterministic holdout split so the uplift figure means something.

**Built for India.** Full Hindi interface including dates, statuses and part names; rupee formatting; FASTag, PUC and RC in the glovebox; monsoon and summer seasonal logic.

## 3. Architecture

```
┌─────────────────────────────┐     ┌──────────────────────────────┐
│  Owner app (React Native)   │     │  Staff console (same app)    │
│  20 screens · EN/HI         │     │  8 screens · 5 roles         │
└──────────────┬──────────────┘     └───────────────┬──────────────┘
               │            REST / JWT              │
               └────────────────┬───────────────────┘
                                ▼
            ┌───────────────────────────────────────────┐
            │        FastAPI  (20 routers, async)       │
            └───────────────────┬───────────────────────┘
                                ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  AI Supervisor                                               │
   │  ┌────────┬────────┬────────┬────────┬──────────┬─────────┐  │
   │  │Service │ Sales  │ Offers │Support │Documents │  Care   │  │
   │  └────────┴────────┴────────┴────────┴──────────┴─────────┘  │
   │              ▼ proposals                                     │
   │  Policy engine — consent · channel · quiet hours · fatigue   │
   │              ▼ allowed                                       │
   │  Outbox  ──▶  Dispatcher (re-checks gate at send time)       │
   └──────────────────────────┬───────────────────────────────────┘
                              ▼
   ┌──────────────────────────────────────────────────────────────┐
   │  Domain services                                             │
   │  owner_twin · service_due · part_health · journey · offers   │
   │  loyalty_engine · scheduling · recalls · kpi · weather       │
   │  driving_insights · glovebox · consent · decisions           │
   └──────────────────────────┬───────────────────────────────────┘
                              ▼
            PostgreSQL (SQLAlchemy 2.0 async + Alembic)
```

**The digital twin** is the centre of gravity. For every vehicle it holds the estimated odometer, driving pace, part wear, warranty position, loyalty tier, open cases and consent state. Agents read it; services update it; the policy engine consults it. Odometer projections are bounded by a plausible daily pace anchored on the last workshop reading, so a simulated trip can raise the estimate without the estimate then raising itself.

**Multi-tenancy** runs through every query: two dealer groups, three stores, tenant-scoped at the data layer rather than filtered in the UI.

## 4. Technology

| Layer | Choice | Why |
|---|---|---|
| API | FastAPI 0.115, Python 3.11 | Async throughout; the AI pipeline is I/O-bound |
| ORM | SQLAlchemy 2.0 async + asyncpg | Typed models, real async driver |
| Migrations | Alembic | Five migrations; runs on every deploy via `start.sh` |
| Database | PostgreSQL 16 | JSONB for twin extensions and reason logs |
| Auth | JWT, separate owner and staff realms | Roles: owner, dealer_admin, salesperson, service_advisor, service_manager, bdc_agent |
| LLM | Claude via `app/ai/llm_gateway.py` | Falls back to a deterministic mock when no API key is set, so the demo never depends on a network call |
| Mobile | React Native, Expo SDK 51, TypeScript | One codebase, APK via EAS |
| Web console | Next.js 15 + Tailwind | Optional desktop view of the same API |
| Deployment | Docker on Render, auto-deploy from `main` | Migrations apply on deploy |

Scale: **69 Python modules**, **51 TypeScript modules**, 20 API routers, 18 domain services, 28 screens, 9 test modules.

## 5. Features

### Owner app (20 screens)

- **Home** — next service with a date range rather than a false-precision day, warranty position, part health, open cases, one relevant offer
- **My Car** — 3D vehicle view, live twin figures, trip-simulated odometer
- **Service** — predicted due date, real slot availability (past slots on the current day are excluded, 90-minute booking lead), booking, history
- **Warranty** — days and kilometres remaining, which limit will end the cover and when, extension plans surfaced only near the end — and a stated reason when they are held back
- **Timeline** — the whole ownership story: delivery, services, documents, cases, recalls
- **Documents / glovebox** — insurance, PUC, RC, FASTag with expiry alerts, opened in-app
- **Trips & Insights** — driving score, harsh-braking and idling analysis, trip simulation
- **Loyalty & Rewards** — tiers, points ledger, redemption
- **Offers** — accessories, service packs, trade-in, upgrade — each with a **Why?** explanation
- **Cases** — raise a complaint, track it, hand off to a human
- **Chat** — the AI assistant, answering from the twin rather than from a script
- **Privacy** — consent per purpose, quiet hours, the full decision log, and a data purge that actually purges
- **Preferences** — language (English / हिन्दी), channel, insights on or off

### Staff console (8 screens)

Dashboard with live KPIs · Owner 360 · cases board · conversation queue · task list · trade-in leads · insights with holdout-adjusted uplift · demo control panel.

### The AI layer

Six agents, a supervisor that ranks and filters their proposals, a policy engine with consent/channel/quiet-hours/fatigue rules, an outbox with idempotency keys, and a dispatcher that re-checks the gate before anything is sent. MCP-style tool definitions in `app/ai/mcp_tools.py` expose the twin to the model.

## 6. Running it

### Backend

```bash
cd orkion-backend
python -m venv .venv && .venv\Scripts\activate      # Windows
pip install -r requirements.txt
# set DATABASE_URL=postgresql+asyncpg://user:pass@localhost/orkion
alembic upgrade head
python scripts/seed.py
uvicorn app.main:app --reload
```

API docs at `http://localhost:8000/docs`.

### Mobile app

```bash
cd orkion-mobile
npm install
npx expo start
```

`src/api/client.ts` points at the deployed API by default. For a local backend use `http://10.0.2.2:8000` on an Android emulator, or the machine's LAN IP on a physical device.

### Docker

```bash
cd orkion-infra
docker compose up
```

### Tests

```bash
cd orkion-backend
pytest
```

## 7. Demo credentials

Seeded demo data only — no real customer information anywhere in this repository.

**Owners**

| Name | Email | Password |
|---|---|---|
| Arjun Sharma | `arjun.sharma@demo.in` | `Demo@1234` |
| Priya Mehta | `priya.mehta@demo.in` | `Demo@1234` |

**Staff** (password `Orkion@123` for all seeded staff)

| Name | Email | Role |
|---|---|---|
| Rahul Sharma | `rahul.sharma@prestige.in` | Dealer admin |
| Anjali Singh | `anjali.singh@prestige.in` | Service advisor |
| Kiran Rao | `kiran.rao@prestige.in` | Service manager |
| Sameer Khan | `sameer.khan@prestige.in` | BDC agent |
| Ravi Kumar | `ravi.kumar@prestige.in` | Salesperson |

## 8. A suggested five-minute walkthrough

1. Sign in as **Arjun Sharma**. Home shows a predicted service window, a warranty position close to its end, and worn brake pads — all computed, none hardcoded.
2. Tap **Why?** on the offer. Read the rules that let it through.
3. Open **Warranty**. It names the limit that ends the cover and the date, and explains why plan prices are or are not shown.
4. Open **Trips**, simulate a journey, return to **My Car**: the odometer and the service projection both move — within a plausible pace, not runaway.
5. In **Privacy**, turn marketing consent off. Go back to Home: the offer is gone and the decision log says why.
6. Switch the language to **हिन्दी**. Dates, statuses and part names change too, not only the labels.
7. Sign in as **Rahul Sharma** on the staff side. The same owner appears on Owner 360 with the dealer's view of the twin, and the KPI dashboard reports uplift against a holdout group.

## 9. Repository layout

```
orkion-backend/      FastAPI service
  app/api/           20 routers
  app/services/      18 domain services
  app/ai/            agents, supervisor, policy, LLM gateway, MCP tools
  app/models/        SQLAlchemy models
  alembic/versions/  5 migrations
  scripts/seed.py    demo data
  tests/             9 test modules
orkion-mobile/       React Native owner + staff app (Expo SDK 51)
  src/screens/owner/ 20 screens
  src/screens/staff/ 8 screens
  src/i18n/          English and Hindi dictionaries
orkion-frontend/     Next.js web console
orkion-infra/        Docker Compose
```

## 10. Honest limitations

Worth stating rather than hiding:

- Chat answers and some backend-generated prose (seasonal cards, nudge sentences) are produced in English; the Hindi layer covers the interface, server vocabulary, dates and numbers, not model-generated sentences.
- Weather is driven by a seasonal model per city, not a live forecast API.
- The 3D vehicle view is a parametric model, not a per-variant `.glb`.
- Staff authentication is password-only; TOTP and a full permissions matrix are designed but not built.
- Messages are queued and dispatched through the real gate, but delivery is simulated rather than wired to an SMS or WhatsApp provider.

---

**Team GreenByte** — Arpita (leader), Yukta Yadav
Tek-Qubit Hackathon · Theme 3, Problem Statement 4
