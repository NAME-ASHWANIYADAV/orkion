# ORKION Technical Decisions

## Architecture

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Backend framework | FastAPI + async SQLAlchemy | Native async, Pydantic v2, auto OpenAPI docs |
| Database | PostgreSQL 16 + pgvector | JSONB, pgcrypto, vector search for future RAG |
| Auth | JWT (access 24h + refresh 7d) | Stateless; dual token type ("owner" vs "staff") prevents cross-use |
| Multi-tenancy | tenant_id column on all tables | Simple, fast; RLS can be layered on later |
| Owner identity | OwnerAccount (global) + Customer (tenant-scoped) | One email, multiple dealer relationships |
| AI pipeline | Mock LLM + specialist agents | No OpenAI key required; real LLM swappable via llm_gateway |
| Idempotency | UNIQUE idempotency_key on events, outbox, ledger | Safe retry on any failure |
| Frontend | Next.js 15 App Router + TypeScript | Server components opt-in; typed fetch client |
| Styling | Tailwind + custom ORKION palette | navy #0d1757, teal #00bfa5, midnight #0a0e27 |

## AI Engine

- **Agent proposals**: each of 6 agents runs independently and proposes an action
- **Policy engine**: hard blocks (in_workshop, holdout_group, low response rate)
- **Arbitration**: priority order (complaint > service > document > care > offer > trade-in) + score tiebreak
- **One message per run**: avoids flooding customers; Outbox is idempotent via SHA-256 key
- **Mock LLM**: agents compose messages deterministically; Claude integration planned for Phase 4

## Seed Data Design

- Owner A (Arjun): 80 km/day highway → service_trigger="time", churn_risk low
- Owner B (Priya): 12 km/day city → service_trigger="time", insurance expiring
- Both have 5 closed repair orders → service history populated for Owner Twin
- 240 workshop slots (next 30 days, 8/day skip Sunday) → scheduler always has slots

## File Structure

```
orkion-backend/
  app/
    ai/          # supervisor, agents, mcp_tools
    api/         # auth, owners, vehicles, staff, admin, ai
    core/        # config, security, deps
    db/          # base, session
    models/      # all ORM models
    services/    # owner_twin, (future: loyalty, kpi)
  alembic/versions/  # 0001, 0002
  scripts/seed.py

orkion-frontend/
  app/
    dashboard/   chat/   service/   my-car/
    documents/   loyalty/  warranty/  offers/  tradein/
    staff/dashboard/  staff/owner360/[id]/
  lib/api.ts
```
