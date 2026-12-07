import asyncio
import pathlib
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import (
    auth,
    vehicles,
    owners,
    staff,
    admin,
    ai as ai_routes,
    insights,
    documents,
    loyalty,
    service as service_routes,
    cases,
    preferences,
    analytics,
    journey,
    care,
    offers,
    privacy,
    trips,
    demo,
    upgrade,
)
from app.core.config import settings
from app.db.session import engine
from app.db.base import Base
from app.services import dispatcher


async def _self_ping():
    """Ping own health endpoint every 5 minutes to prevent Render free-tier sleep."""
    await asyncio.sleep(60)  # wait 1 min after startup before first ping
    async with httpx.AsyncClient() as client:
        while True:
            try:
                await client.get("https://orkion.onrender.com/api/v1/health", timeout=10)
            except Exception:
                pass
            await asyncio.sleep(300)  # 5 minutes


@asynccontextmanager
async def lifespan(app: FastAPI):
    pathlib.Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
    task = asyncio.create_task(_self_ping())
    # The outbox only reaches owners because this runs; without it every
    # decision the supervisor makes sits waiting for a person to press Send.
    sender = asyncio.create_task(dispatcher.run_forever())
    yield
    task.cancel()
    sender.cancel()


app = FastAPI(
    title="ORKION API",
    version="1.0.0",
    description="AI-Powered Automotive Ownership Ecosystem",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://frontend:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static file uploads
pathlib.Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
# Uploaded documents are NOT mounted here. They are served by
# app/api/documents.py:open_document_file, which checks a signature bound to
# the document id, its path and a ten-minute expiry. A static mount would
# have handed any owner's insurance paper to anyone who guessed the path.

# Routers — auth needs /api/v1 prefix; others already have it in their own prefix
app.include_router(auth.router, prefix="/api/v1")
app.include_router(owners.router)
app.include_router(vehicles.router)
app.include_router(staff.router)
app.include_router(admin.router)
app.include_router(ai_routes.router)
app.include_router(insights.router)
app.include_router(documents.router)
app.include_router(loyalty.router)
app.include_router(service_routes.router)
app.include_router(cases.router)
app.include_router(preferences.router)
app.include_router(analytics.router)
app.include_router(journey.router)
app.include_router(care.router)
app.include_router(offers.router)
app.include_router(privacy.router)
app.include_router(trips.router)
app.include_router(demo.router)
app.include_router(upgrade.router)


@app.get("/api/v1/health", tags=["health"])
async def health():
    return {"status": "ok", "version": "1.0.0"}
