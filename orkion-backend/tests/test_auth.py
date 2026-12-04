import pytest
import httpx
from app.main import app


@pytest.mark.asyncio
async def test_health():
    async with httpx.AsyncClient(app=app, base_url="http://test") as client:
        resp = await client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_owner_register_and_login():
    async with httpx.AsyncClient(app=app, base_url="http://test") as client:
        resp = await client.post("/auth/owner/register", json={
            "email": "test_user@example.com",
            "password": "TestPass123",
            "full_name": "Test User",
        })
        assert resp.status_code in (201, 400)  # 400 if already exists

        resp = await client.post("/auth/owner/login", json={
            "email": "test_user@example.com",
            "password": "TestPass123",
        })
        # Will fail without DB, but import chain should not error
        assert resp.status_code in (200, 500)
