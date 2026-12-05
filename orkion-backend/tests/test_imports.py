"""Smoke tests: verify all modules import without errors and all routers register."""
import pytest
from fastapi.testclient import TestClient


def test_app_imports():
    """All routers must import without AttributeError or ImportError."""
    from app.main import app
    assert app is not None


def test_all_routes_registered():
    """Verify all expected API routes exist in the app."""
    from app.main import app
    routes = {r.path for r in app.routes}

    expected = [
        "/api/v1/health",
        "/api/v1/auth/owner/register",
        "/api/v1/auth/owner/login",
        "/api/v1/auth/staff/login",
        "/api/v1/owners/me",
        "/api/v1/vehicles/",
        "/api/v1/staff/customers/",
        "/api/v1/ai/supervisor/run",
        "/api/v1/ai/chat",
        "/api/v1/ai/chat/history",
        "/api/v1/loyalty/me",
        "/api/v1/documents/my",
        "/api/v1/service/book",
        "/api/v1/cases/",
        "/api/v1/cases/my",
        "/api/v1/preferences/",
        "/api/v1/analytics/kpis",
        "/api/v1/analytics/churn-list",
        "/api/v1/insights/wear-forecast",
    ]

    for path in expected:
        assert path in routes, f"Route {path!r} not registered"


def test_health_endpoint():
    """Health check returns ok."""
    from app.main import app
    with TestClient(app) as client:
        resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"


def test_openapi_schema_generates():
    """OpenAPI schema must generate without errors (validates all models/routes)."""
    from app.main import app
    with TestClient(app) as client:
        resp = client.get("/openapi.json")
    assert resp.status_code == 200
    schema = resp.json()
    assert "paths" in schema
    # Verify all expected paths are in schema
    for path in ["/api/v1/health", "/api/v1/analytics/kpis", "/api/v1/cases/"]:
        assert path in schema["paths"], f"{path} missing from OpenAPI schema"
