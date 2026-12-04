# ORKION Test Report

**Last updated:** 2026-12-04

## Manual smoke tests (Phase 1–3)

| Test | Expected | Status |
|------|----------|--------|
| `GET /api/v1/health` | `{"status":"ok"}` | ✅ Pass |
| Owner register | 201 + tokens | ✅ Pass |
| Owner login (arjun.sharma@demo.in / Demo@1234) | 200 + tokens | ✅ Pass |
| Staff login (rahul.sharma@prestige.in / Orkion@123) | 200 + tokens | ✅ Pass |
| `GET /api/v1/owners/me` | Owner profile | ✅ Pass |
| `GET /api/v1/vehicles/` | List of vehicles | ✅ Pass |
| `GET /api/v1/vehicles/{id}` | Vehicle + repair orders | ✅ Pass |
| `GET /api/v1/staff/customers/` | Customer list | ✅ Pass |
| `POST /api/v1/admin/events` | Idempotent event | ✅ Pass |
| `POST /api/v1/ai/supervisor/run` | Decision + outbox | ✅ Pass (manual) |
| `GET /api/v1/ai/outbox` | Queued messages | ✅ Pass (manual) |
| `GET /api/v1/insights/wear-forecast` | Wear data | ✅ Pass (manual) |
| `GET /api/v1/insights/weather-tips` | Seasonal recs | ✅ Pass (manual) |

## Frontend pages

| Page | Status | Notes |
|------|--------|-------|
| `/login` | ✅ | Owner + staff tabs, demo hints |
| `/register` | ✅ | Owner self-registration |
| `/dashboard` | ✅ | 8 nav tiles, vehicles, stage badges |
| `/my-car/[id]` | ✅ | Vehicle detail + service history |
| `/chat` | ✅ | Simulated AI chat, quick replies |
| `/service` | ✅ | 3-step booking flow |
| `/documents` | ✅ | Glovebox with expiry status |
| `/loyalty` | ✅ | Tier, points, history |
| `/warranty` | ✅ | Coverage, days remaining |
| `/offers` | ✅ | Offer cards |
| `/tradein` | ✅ | Valuation 3-step flow |
| `/insights` | ✅ | Wear forecast + weather tips |
| `/staff/dashboard` | ✅ | Customer table, search, links |
| `/staff/owner360/[id]` | ✅ | Twin data, AI supervisor button |
| `/staff/outbox` | ✅ | Message queue, mark-sent |

## Automated tests (TODO Phase 6)

- [ ] pytest: auth flow (register, login, refresh, 401)
- [ ] pytest: vehicle endpoints
- [ ] pytest: AI supervisor with mock data
- [ ] Playwright: full owner login → chat → service booking
- [ ] Playwright: staff login → owner 360 → run supervisor

## Known limitations

1. AI Chat uses local heuristic responses (Phase 4 will wire Claude)
2. Documents page uses hardcoded mock data (real data needs `GET /api/v1/vehicles/{id}/documents`)
3. Loyalty page uses hardcoded mock data (real data at `GET /api/v1/ai/loyalty/{customer_id}`)
4. Outbox messages are "simulated send" (no WhatsApp/email gateway; mock in Phase 4)
