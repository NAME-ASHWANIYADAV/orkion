# ORKION Project Status

**Last Updated:** 2026-12-04  
**Current Iteration:** Iteration 5 Complete

---

## Phase Completion

| Phase | Status | Notes |
|-------|--------|-------|
| Phase 1: Foundation | ✅ Complete | DB, auth, vehicles, seed data |
| Phase 2: AI Engine | ✅ Complete | Owner Twin, 6 agents, Supervisor, MCP tools, LLM Gateway |
| Phase 3: Owner App | ✅ Complete | All pages wired to real APIs |
| Phase 4: Staff Console | ✅ Complete | Dashboard, Outbox, Owner360, Tasks, Analytics |
| Phase 5: 3D/Visual | ✅ Complete | CSS 3D vehicle, timeline, animated loyalty ring |
| Phase 6: Production | ✅ Complete | nginx, docker-compose.prod.yml, demo panel |

---

## Iteration 1 — ✅ Complete

- Real documents API with file upload/delete  
- Real loyalty API with auto-create  
- Service booking writes to Appointment table  
- AI chat wired to LLM Gateway  
- Staff API uses `orkion_staff_token` correctly  
- All field name mismatches fixed  

## Iteration 5 — ✅ Complete

### Infrastructure:
- `nginx.conf` — Reverse proxy config: `/api/` → backend, `/auth/` → backend, `/` → frontend, WebSocket upgrade for HMR
- `orkion-infra/docker-compose.prod.yml` — Production compose: nginx service, no source mounts, resource limits, `orkion_internal` network, Let's Encrypt volume stubs
- `orkion-infra/.env.prod.example` — Production env template (never commit real values)

### Backend:
- `app/api/admin.py` — Added `GET /api/v1/admin/demo-status` (counts customers/vehicles/events)
- `app/api/ai.py` — Added `POST /api/v1/ai/supervisor/run-all` (bulk trigger for all tenant customers, used by demo panel)

### Frontend:
- `app/staff/demo/page.tsx` — Demo control panel: tenant status, Reset & Re-seed button, bulk AI run, activity log
- `app/staff/dashboard/page.tsx` — Added "Demo" nav link

---

## Iteration 4 — ✅ Complete

### Frontend (Premium UI):
- `app/my-car/[id]/3d/page.tsx` — CSS 3D vehicle model with drag-to-rotate, auto-rotate toggle, 4 hotspot overlays (Engine, Tyres, Battery, Brakes) with detail cards
- `app/my-car/[id]/timeline/page.tsx` — 12-month ownership timeline built from real API data (delivery date + repair orders + warranty expiry), vertical spine with milestone dots
- `app/loyalty/page.tsx` — Replaced flat progress bar with animated SVG ring (ease-out cubic animation on mount, tier color glow, center point label)
- `app/my-car/[id]/page.tsx` — Added 3D View and Timeline CTAs

---

## Iteration 3 — ✅ Complete

### Frontend:
- `app/staff/owner360/[id]/page.tsx` — Enriched with Cases + Outbox sections, churn risk bar, in-workshop badge, loyalty tier coloring
- `app/dashboard/page.tsx` — Notification badge on Cases tile (red dot with count), alert chip in header when open cases exist
- `lib/api.ts` — Added `cases` module (`myCases`, `submit`), exported via `api.cases`
- `app/staff/owner360/[id]/page.tsx` — Removed unused `Star` import (TypeScript clean)

---

## Iteration 2 — ✅ Complete

### Backend:
- `app/api/cases.py` — Cases/complaints (owner submit, staff manage)
- `app/api/preferences.py` — Privacy consent management
- `app/api/analytics.py` — KPIs, churn list, service summary
- All registered in `app/main.py`

### Frontend:
- `app/cases/page.tsx` — Owner complaint submission + history
- `app/preferences/page.tsx` — Privacy toggles + channel/language prefs
- `app/staff/tasks/page.tsx` — Staff task queue (cases + outbox)
- `app/staff/analytics/page.tsx` — Manager KPI dashboard + churn list
- Staff dashboard nav updated with Analytics + Tasks links
- Owner dashboard updated: Cases + Settings tiles

### Tests:
- `tests/conftest.py` — Shared fixtures
- `tests/test_imports.py` — Route registration + OpenAPI schema smoke test
- `tests/test_models.py` — ORM field verification (catches regressions)
- `tests/test_ai_agents.py` — 20 unit tests for all 6 AI agents
- `tests/test_mcp_tools.py` — 12 unit tests for MCP data layer

---

## API Surface (Complete)

### Owner APIs (JWT: orkion_token)
| Endpoint | Description |
|----------|-------------|
| `POST /auth/owner/register` | Register |
| `POST /auth/owner/login` | Login |
| `GET /api/v1/owners/me` | Profile |
| `GET /api/v1/vehicles/` | List vehicles |
| `GET /api/v1/vehicles/{id}` | Vehicle + ROs |
| `GET /api/v1/documents/my` | All owner docs |
| `GET /api/v1/documents/vehicle/{id}` | Vehicle docs |
| `POST /api/v1/documents/vehicle/{id}/upload` | Upload file |
| `DELETE /api/v1/documents/{id}` | Delete doc |
| `GET /api/v1/loyalty/me` | Loyalty + ledger |
| `POST /api/v1/service/book` | Book appointment |
| `GET /api/v1/service/my-appointments` | My bookings |
| `POST /api/v1/cases/` | Submit case |
| `GET /api/v1/cases/my` | My cases |
| `GET /api/v1/preferences/` | Get prefs |
| `PUT /api/v1/preferences/` | Update prefs |
| `POST /api/v1/ai/chat` | AI chat message |
| `GET /api/v1/ai/chat/history` | Chat history |
| `GET /api/v1/insights/wear-forecast` | Wear forecast |
| `GET /api/v1/insights/weather-tips` | Weather tips |

### Staff APIs (JWT: orkion_staff_token)
| Endpoint | Description |
|----------|-------------|
| `POST /auth/staff/login` | Staff login |
| `GET /api/v1/staff/customers/` | List customers |
| `GET /api/v1/staff/customers/{id}` | Customer detail |
| `POST /api/v1/ai/supervisor/run` | Trigger AI pipeline |
| `GET /api/v1/ai/owner-twin/{id}` | Owner Twin |
| `GET /api/v1/ai/outbox` | Message outbox |
| `POST /api/v1/ai/outbox/{id}/mark-sent` | Mark sent |
| `GET /api/v1/cases/staff` | All cases |
| `PATCH /api/v1/cases/staff/{id}` | Update case |
| `GET /api/v1/analytics/kpis` | KPI tiles |
| `GET /api/v1/analytics/churn-list` | Churn risk list |
| `GET /api/v1/analytics/service-summary` | RO status counts |

---

## Known Issues

| ID | Description | Severity | Status |
|----|-------------|----------|--------|
| BUG-001 | Staff token mismatch (owner token used for staff calls) | High | Fixed |
| BUG-002 | WorkshopSlot.capacity field didn't exist | Medium | Fixed |
| BUG-003 | Document field names wrong in mcp_tools | Medium | Fixed |
| BUG-004 | Vehicle/RepairOrder field mismatch frontend↔backend | High | Fixed |

---

## Running Services (Docker Compose)

```
cd orkion-backend && docker-compose up -d
```

- Backend: http://localhost:8000
- Frontend: http://localhost:3000  
- API Docs: http://localhost:8000/docs

## Running Tests

```
cd orkion-backend
pip install -r requirements.txt
pytest
```
