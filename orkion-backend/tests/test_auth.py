import os

import pytest
import httpx
from app.main import app

# Registering and signing in both write to Postgres. There is no database in a
# bare checkout, and a test that cannot run should say so rather than fail.
needs_db = pytest.mark.skipif(
    not os.environ.get("DATABASE_URL"),
    reason="needs a database: set DATABASE_URL to run it",
)


@pytest.mark.asyncio
async def test_health():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


@needs_db
@pytest.mark.asyncio
async def test_owner_register_and_login():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/api/v1/auth/owner/register", json={
            "email": "test_user@example.com",
            "password": "TestPass123",
            "full_name": "Test User",
        })
        assert resp.status_code in (201, 400)  # 400 if already exists

        resp = await client.post("/api/v1/auth/owner/login", json={
            "email": "test_user@example.com",
            "password": "TestPass123",
        })
        assert resp.status_code == 200
        assert resp.json()["access_token"]
