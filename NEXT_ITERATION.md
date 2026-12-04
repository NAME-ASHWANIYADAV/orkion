# ORKION — Next Iteration Plan

**Current:** Iteration 5 ✅ Complete — All planned phases delivered  
**Next:** Iteration 6 (optional — Playwright E2E, SSL/certbot setup, push notifications)

---

## Iteration 3 — Hardening, Notifications & Polish

### Backend
1. **Alembic migration for new tables** — Generate and verify migration includes `cases`, `appointments`, `loyalty_accounts`, `loyalty_ledger`, `owner_twins`, `message_outbox`, `decisions`, `proposals`, `valuations`, `conversations`, `messages`
2. **Push notification stub** — `POST /api/v1/notifications/send` (stores in outbox with channel=push, can be extended to FCM)
3. **Admin seed refresh** — `POST /api/v1/admin/seed-demo` resets demo tenant to known state for demos

### Frontend
1. **Notification badge** — Show count on dashboard header when outbox has queued messages
2. **Service booking confirmation email** — Show booking ID prominently, add "Add to Calendar" CTA
3. **Staff Owner 360 — full data** — Cases, loyalty points, outbox history all in one view
4. **Responsive polish** — Verify all pages on 375px mobile viewport

### Tests
1. `tests/test_service_booking.py` — Integration test for appointment creation flow
2. `tests/test_owner_twin.py` — Verify twin compute service calculates fields correctly
3. E2E flow: register → login → list vehicles → book service → verify appointment exists

---

## Iteration 4 — Phase 5 Premium UI

1. **Three.js vehicle** — `app/my-car/[id]/3d.tsx` — Interactive 3D model with rotation, zoom, hotspot overlays for service points
2. **12-month ownership timeline** — SVG/Canvas timeline with milestone markers (delivery, services, warranty expiry, upcoming)
3. **Animated loyalty progress ring** — Replace bar chart with circular ring with animated fill on page load

---

## Iteration 5 — Phase 6 Production

1. **nginx reverse proxy** — `nginx.conf` with `/api` → backend, `/` → frontend
2. **Production docker-compose** — `docker-compose.prod.yml` with health checks, restart policies, volume mounts
3. **SSL/TLS** — Let's Encrypt via certbot
4. **Demo control panel** — Staff-only page to reset/seed tenant for sales demos
5. **Playwright E2E** — Full owner flow: register → login → chat → service booking
