from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import auth, vehicles, owners, staff, admin, ai as ai_routes, insights, documents, loyalty, service as service_routes, cases, preferences, analytics
from app.core.config import settings
from app.db.session import engine
from app.db.base import Base

import pathlib


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure upload dir exists
    pathlib.Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
    yield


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
app.mount("/files", StaticFiles(directory=settings.UPLOAD_DIR), name="files")

# Routers
app.include_router(auth.router)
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


@app.get("/api/v1/health", tags=["health"])
async def health():
    return {"status": "ok", "version": "1.0.0"}
