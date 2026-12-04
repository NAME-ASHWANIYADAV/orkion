# ORKION Bug Tracker

## Open

None currently.

## Resolved

| # | Bug | Fix | Phase |
|---|-----|-----|-------|
| 1 | Edit tool parameter names wrong (old_text/new_text) | Used correct old_string/new_string | 1 |
| 2 | Missing refresh_tokens table in design spec | Added table definition before writing spec | 1 |
| 3 | Vehicle model fields mismatched between backend schema and frontend types | Updated lib/api.ts Vehicle/RepairOrder interfaces to match actual backend serialization | 3 |
| 4 | `api` named export missing in lib/api.ts | Added `export const api = { auth, owner, vehicles, staff }` | 3 |

## Notes

- LoyaltyLedger and MessageOutbox have UNIQUE idempotency_key — duplicate inserts will raise IntegrityError; callers must catch and treat as "already processed"
- Owner Twin refresh is fully idempotent; safe to call on every event
- AI Supervisor outbox key is SHA-256 of `{customer_id}:{action_type}:{channel}` — will silently prevent duplicate messages of same type/channel
