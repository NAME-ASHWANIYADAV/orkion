# ORKION Phase 1 — Foundation Design

**Date:** 2026-12-04  
**Scope:** Phase 1 of 6. Establishes the project skeleton, database, authentication, infrastructure, and minimal seed data that every subsequent phase depends on.  
**Decisions captured from:** brainstorming session with user.

---

## 1. What Phase 1 Delivers

| Deliverable | Done when |
|-------------|-----------|
| Two Git repos scaffolded | `orkion-backend` and `orkion-frontend` exist with working Dockerfiles |
| Infrastructure repo | `orkion-infra/docker-compose.yml` starts all 4 services with one command |
| Database schema + migrations | Alembic migrations run on startup; all Phase 1 tables exist |
| Authentication | Owner and staff JWT flows work end-to-end |
| Seed data | Owner A, Owner B, 10 other owners, 12 vehicles, ~60 repair orders, 2 tenants, 3 stores, 18 staff, 30 days of workshop slots |
| Core read APIs | Authenticated owner can list their vehicles and view service history |
| Health check | `GET /api/v1/health` returns `{"status":"ok"}` |
| Demo event endpoint | `POST /api/v1/admin/events` accepts demo trigger payloads (no processing yet — stored in `events` table) |

Phase 1 produces no frontend UI beyond a login page stub. It is the bedrock Phase 2 (AI Engine) and Phase 3 (Owner App) build on.

---

## 2. Repository Structure

### Option chosen: B — Two separate repos + one infra repo

```
orkion-backend/          Python 3.12 · FastAPI · SQLAlchemy (async) · Alembic
orkion-frontend/         Next.js 14 (App Router) · TypeScript · Tailwind · shadcn/ui
orkion-infra/            docker-compose.yml only
```

The three folders sit side by side on the developer's machine. The infra repo's compose file uses relative build contexts pointing to the sibling folders.

### Backend layout

```
orkion-backend/
├── app/
│   ├── api/
│   │   ├── auth.py          # /auth/owner/* and /auth/staff/*
│   │   ├── vehicles.py      # /api/v1/vehicles/*
│   │   ├── customers.py     # /api/v1/staff/customers/*
│   │   └── admin.py         # /api/v1/admin/* (seed, events)
│   ├── models/              # SQLAlchemy ORM models (one file per domain group)
│   ├── schemas/             # Pydantic v2 schemas
│   ├── services/            # Business logic, no direct DB calls
│   ├── db/
│   │   ├── session.py       # Async engine + session factory
│   │   └── base.py          # Declarative base
│   ├── core/
│   │   ├── config.py        # Settings from env vars (pydantic-settings)
│   │   ├── security.py      # JWT encode/decode, password hashing
│   │   └── deps.py          # FastAPI dependencies (get_current_owner, etc.)
│   └── main.py              # App factory, routers, CORS, StaticFiles
├── scripts/
│   └── seed.py              # Standalone seeder (run via `docker compose exec backend python scripts/seed.py`)
├── tests/
│   └── test_auth.py         # Smoke tests for register + login
├── alembic/
│   ├── env.py
│   └── versions/            # Migration files
├── Dockerfile
├── requirements.txt
└── .env.example
```

### Frontend layout

```
orkion-frontend/
├── app/
│   ├── (auth)/
│   │   ├── login/page.tsx
│   │   └── register/page.tsx
│   ├── (owner)/
│   │   └── dashboard/page.tsx   # Stub — wired to real API, shows vehicle list
│   └── (staff)/
│       └── dashboard/page.tsx   # Stub — shows seeded customers
├── components/
│   └── ui/                      # shadcn/ui primitives
├── lib/
│   └── api.ts                   # Typed fetch wrapper
├── Dockerfile
├── package.json
└── .env.example
```

---

## 3. Infrastructure

### Services

| Service | Image | Port | Notes |
|---------|-------|------|-------|
| `postgres` | `postgres:16-alpine` | 5432 | Volume `orkion_pgdata`; `pgvector` extension enabled via init SQL |
| `redis` | `redis:7-alpine` | 6379 | Used by Phase 2 for event queues; Phase 1 just starts it |
| `backend` | Built from `../orkion-backend` | 8000 | Volume `./uploads:/app/uploads` for local file storage |
| `frontend` | Built from `../orkion-frontend` | 3000 | `NEXT_PUBLIC_API_URL=http://localhost:8000` |

### File storage

Owner-uploaded documents (PDF, images) are written to `/app/uploads/{tenant_id}/{owner_id}/` inside the backend container. This path is a Docker bind-mount to `orkion-infra/uploads/` on the host. FastAPI serves it via `StaticFiles` at `/files/*`. The storage interface is abstracted behind `app/services/storage.py` so a future implementation can swap to S3 without touching routes.

### Environment variables

**`orkion-backend/.env.example`**
```
DATABASE_URL=postgresql+asyncpg://orkion:orkion@postgres:5432/orkion
REDIS_URL=redis://redis:6379
SECRET_KEY=change-me-in-production
ACCESS_TOKEN_EXPIRE_MINUTES=1440
REFRESH_TOKEN_EXPIRE_DAYS=7
UPLOAD_DIR=/app/uploads
SEED_ENABLED=true
```

**`orkion-frontend/.env.example`**
```
NEXT_PUBLIC_API_URL=http://localhost:8000
```

---

## 4. Database Schema

### Design principles

- All PKs are UUIDs (`gen_random_uuid()`).
- Every tenant-scoped table carries `tenant_id UUID NOT NULL REFERENCES tenants(id)`.
- PostgreSQL Row-Level Security is enabled on all tenant-scoped tables. A session variable `app.current_tenant_id` is set at the start of each request; RLS policies filter on it.
- `pgvector` extension is created on startup — Phase 2 will add vector columns to `owner_twins`.
- An `events` table is append-only with an `idempotency_key` unique constraint to prevent duplicate event processing.

### Tables

#### Tenancy group
```sql
tenants (id, name, slug, settings_json, created_at)
stores  (id, tenant_id, name, address, city, timezone, created_at)
```

#### Staff group
```sql
staff_roles   (id, name)   -- service_advisor | salesperson | bdc_agent | service_manager | dealer_admin
staff_users   (id, tenant_id, store_id, role_id, full_name, email, hashed_password, is_active, created_at)
```

#### Owner / customer group
```sql
owner_accounts  (id, email, hashed_password, full_name, phone, created_at)
                -- global; not tenant-scoped
customers       (id, tenant_id, owner_account_id, preferred_channel, preferred_language,
                 marketing_consent, service_consent, created_at)
                -- tenant-scoped relationship record
```

#### Vehicle group
```sql
vehicle_models  (id, make, model, variant, year, fuel_type, transmission)
vehicles        (id, tenant_id, customer_id, vehicle_model_id, vin, reg_number,
                 color, purchase_date, delivery_date, odometer_at_delivery,
                 estimated_daily_km, ownership_stage, created_at)
deals           (id, tenant_id, vehicle_id, customer_id, sale_date, sale_price,
                 loan_amount, loan_outstanding, salesperson_id, created_at)
```

#### Service group
```sql
repair_orders   (id, tenant_id, vehicle_id, store_id, ro_number, status,
                 open_date, close_date, total_amount, service_type, notes)
workshop_slots  (id, store_id, slot_date, slot_time, duration_minutes, is_available)
appointments    (id, tenant_id, vehicle_id, slot_id, customer_id, status,
                 confirmed_at, cancelled_at, created_at)
```

#### Document group
```sql
documents       (id, tenant_id, customer_id, vehicle_id, doc_type, file_path,
                 expires_at, ocr_data_json, created_at)
```

#### Auth group
```sql
refresh_tokens  (id, owner_account_id UUID REFERENCES owner_accounts(id),
                 staff_user_id UUID REFERENCES staff_users(id),
                 token_hash TEXT NOT NULL, expires_at TIMESTAMPTZ, created_at)
```

#### Event / audit group
```sql
events          (id, tenant_id, event_type, payload_json, idempotency_key UNIQUE,
                 created_at)
                -- append-only; Phase 2 AI engine subscribes to this table
audit_log       (id, tenant_id, actor_id, actor_type, action, resource_type,
                 resource_id, diff_json, created_at)
```

---

## 5. Authentication

### Owner flow
1. `POST /auth/owner/register` — email + password + name → creates `owner_accounts` row, returns tokens.
2. `POST /auth/owner/login` — email + password → bcrypt verify → returns `access_token` (JWT, 24h) + `refresh_token` (7d, stored in `refresh_tokens` table).
3. `POST /auth/owner/refresh` — exchange refresh token for new access token.

### Staff flow
1. `POST /auth/staff/login` — email + password → returns JWT with claims `{sub, role, tenant_id, store_id}`.
2. `POST /auth/staff/refresh` — same pattern.

### JWT structure
```json
{
  "sub": "<user_id>",
  "type": "owner|staff",
  "role": "service_advisor|...",
  "tenant_id": "<uuid>",
  "store_id": "<uuid>",
  "exp": 1234567890
}
```

### FastAPI dependencies
- `get_current_owner` — validates JWT, type must be `owner`, returns `OwnerAccount`.
- `get_current_staff` — validates JWT, type must be `staff`, returns `StaffUser` with role.
- `require_role(*roles)` — wraps `get_current_staff`; raises 403 if role not in allowed list.
- `get_db` — yields async session with `app.current_tenant_id` session variable set for RLS.

---

## 6. API Surface (Phase 1)

All routes under `/api/v1/` except auth.

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/v1/health` | None | Liveness check |
| POST | `/auth/owner/register` | None | Create owner account |
| POST | `/auth/owner/login` | None | Owner login |
| POST | `/auth/owner/refresh` | None | Refresh access token |
| POST | `/auth/staff/login` | None | Staff login |
| GET | `/api/v1/owners/me` | Owner JWT | Owner profile |
| GET | `/api/v1/vehicles/` | Owner JWT | List owner's vehicles |
| GET | `/api/v1/vehicles/{id}` | Owner JWT | Vehicle detail + repair orders |
| GET | `/api/v1/staff/customers/` | Staff JWT | Paginated customer list (tenant-scoped) |
| GET | `/api/v1/staff/customers/{id}` | Staff JWT | Owner 360 stub |
| POST | `/api/v1/admin/seed` | Staff JWT (dealer_admin) + SEED_ENABLED=true | Run seeder |
| POST | `/api/v1/admin/events` | Staff JWT (dealer_admin) | Inject demo event into `events` table |

### Frontend API client (`lib/api.ts`)
Typed wrapper around `fetch`. Reads `NEXT_PUBLIC_API_URL`. Attaches `Authorization: Bearer <token>` from `localStorage`. On 401, clears token and redirects to login. No external SDK.

---

## 7. Seed Data (Minimal)

Script: `scripts/seed.py`. Idempotent — safe to run multiple times (upserts by slug/email/vin).

| Entity | Count |
|--------|-------|
| Tenants | 2 (Prestige Auto Group, Metro Motors) |
| Stores | 3 (Prestige Delhi, Prestige Mumbai, Metro Bangalore) |
| Staff users | 18 (mix of roles across stores; known demo credentials in `.env.example`) |
| Vehicle models | 8 (Maruti Swift, Hyundai Creta, Tata Nexon, etc.) |
| Owner accounts | 12 (Owner A: Arjun Sharma, Owner B: Priya Mehta, 10 others) |
| Customers | 12 (linked to Prestige Delhi for demo) |
| Vehicles | 12 |
| Deals | 12 |
| Repair orders | ~60 (5 per vehicle across 18 months) |
| Workshop slots | 30 days × 8 slots/day × 1 store = 240 slots |
| Documents | 2 per vehicle (RC + insurance stubs) |

**Owner A profile** (Arjun Sharma):
- Vehicle: Hyundai Creta 2023, red, VIN `MALA241BSPM123456`
- Estimated daily km: 80 (highway dominant)
- Preferred channel: whatsapp (stored in preferences)
- Delivery date: 14 months ago
- 5 repair orders, last service 4 months ago
- Ownership stage: `service_due`

**Owner B profile** (Priya Mehta):
- Vehicle: Maruti Swift 2023, white, VIN `MA3FJEB1S00234567`
- Estimated daily km: 12 (city stop-and-go)
- Preferred channel: email
- Delivery date: 16 months ago
- 5 repair orders, last service 6 months ago
- Ownership stage: `service_due`

---

## 8. Definition of Done for Phase 1

- [ ] `docker compose up` starts all 4 services, no errors, within 60 seconds
- [ ] `GET /api/v1/health` returns 200
- [ ] Owner registers with email + password, receives JWT
- [ ] Owner logs in, JWT validates, `GET /api/v1/owners/me` returns profile
- [ ] Staff logs in with seeded credentials, JWT carries correct role + tenant_id
- [ ] `POST /api/v1/admin/seed` populates all seed entities (idempotent)
- [ ] `GET /api/v1/vehicles/` returns Owner A's vehicle when authenticated as Owner A
- [ ] `GET /api/v1/vehicles/` returns Owner B's vehicle when authenticated as Owner B
- [ ] RLS: Owner A cannot see Owner B's data (different tenant would apply; same tenant, different customer — API layer enforces customer ownership)
- [ ] `POST /api/v1/admin/events` stores event row with idempotency_key; duplicate key returns 200 without inserting a second row
- [ ] Frontend login page posts to backend, stores JWT, redirects to dashboard stub
- [ ] All Alembic migrations apply cleanly on a fresh database

---

## 9. What Phase 1 Intentionally Does Not Build

- No AI agents, Owner Twin, or MCP servers (Phase 2)
- No owner-facing UI beyond login + vehicle list stub (Phase 3)
- No document upload UI (Phase 3)
- No service booking UI (Phase 3)
- No staff console UI (Phase 5)
- No real-time WebSocket connections (Phase 3)
- No background workers / Celery / ARQ (Phase 2)
