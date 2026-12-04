# ORKION Implementation Roadmap

## Phase 1 — Foundation ✅
- [x] FastAPI + SQLAlchemy async + Alembic
- [x] JWT auth (owner + staff dual-token)
- [x] 13 ORM models + initial migration
- [x] Seed data: 2 tenants, 18 staff, 12 owners, 240 workshop slots
- [x] Next.js 15 frontend, login/register, owner dashboard, staff dashboard
- [x] Docker Compose with pgvector + Redis

## Phase 2 — AI Engine ✅
- [x] Phase 2 migration (15 new tables)
- [x] Owner Twin ORM + compute service
- [x] 7 MCP tool modules (CRM, service, scheduler, docs, offers, loyalty, valuation)
- [x] 6 specialist agents (Service, Sales, Offers, Support, Documents, Care)
- [x] AI Supervisor with policy engine + arbitration
- [x] Decision log + MessageOutbox (idempotent)
- [x] AI API routes: supervisor/run, owner-twin, outbox, conversations
- [x] Owner 360 page with live supervisor trigger

## Phase 3 — Core Owner App ✅
- [x] Dashboard (8 nav tiles, vehicle cards, stage badges)
- [x] My Car detail (service history, warranty, specs)
- [x] AI Chat (simulated, animated, quick replies)
- [x] Service booking 3-step flow
- [x] Digital Glovebox (documents with expiry alerts)
- [x] Loyalty (tier, progress bar, earn actions, ledger)
- [x] Warranty (coverage list, days remaining, extend CTA)
- [x] Offers grid
- [x] Trade-in valuation flow

## Phase 4 — Advanced Intelligence (Next)
- [ ] Driving insights engine (highway/city split, rough road score)
- [ ] Wear forecast (brake pads, tyres, timing belt, battery)
- [ ] Weather-based recommendations (monsoon, winter)
- [ ] Recall management (seed recalls, notify owners)
- [ ] Accessory recommendations (seed accessories table)
- [ ] KPI snapshot cron (daily rollup for manager dashboard)
- [ ] Real LLM gateway (Claude claude-sonnet-4-6 with mock fallback)

## Phase 5 — 3D + Staff Console
- [ ] Three.js interactive vehicle (hotspot overlays)
- [ ] 12-month ownership timeline view
- [ ] Full staff console (task queue, case management, outbox review)
- [ ] Manager dashboard (KPI tiles, churn list, response rate chart)
- [ ] BDC agent queue (filtered by action_type)

## Phase 6 — Tests + Demo
- [ ] pytest integration tests (auth, vehicles, AI supervisor)
- [ ] E2E with Playwright (login, service booking, chat)
- [ ] Demo control panel (inject events, reset Owner Twins)
- [ ] Production docker-compose (nginx, SSL, secrets)
