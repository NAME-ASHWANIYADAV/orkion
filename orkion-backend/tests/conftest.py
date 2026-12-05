"""Shared pytest fixtures for ORKION backend tests."""
import pytest
import pytest_asyncio
import httpx
from app.main import app


@pytest_asyncio.fixture
async def client():
    """Async HTTP client wired to the FastAPI app (no real DB needed for import tests)."""
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@pytest.fixture
def owner_credentials():
    return {"email": "smoketest_owner@orkion.test", "password": "OrkionTest123!", "full_name": "Smoke Test Owner"}


@pytest.fixture
def staff_credentials():
    return {"email": "smoketest_staff@orkion.test", "password": "OrkionStaff123!"}
