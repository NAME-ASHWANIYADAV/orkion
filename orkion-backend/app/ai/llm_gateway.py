"""LLM Gateway — wraps Claude claude-sonnet-4-6 with mock fallback when no API key is set."""
from __future__ import annotations

import os
from typing import Any


async def complete(system: str, user: str, max_tokens: int = 500) -> str:
    """Call Claude if ANTHROPIC_API_KEY is set, otherwise return a deterministic mock."""
    api_key = os.getenv("ANTHROPIC_API_KEY")
    if api_key:
        return await _call_claude(api_key, system, user, max_tokens)
    return _mock_complete(user)


async def _call_claude(api_key: str, system: str, user: str, max_tokens: int) -> str:
    try:
        import httpx
        async with httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": api_key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json={
                    "model": "claude-sonnet-4-6",
                    "max_tokens": max_tokens,
                    "system": system,
                    "messages": [{"role": "user", "content": user}],
                },
            )
            resp.raise_for_status()
            data = resp.json()
            return data["content"][0]["text"]
    except Exception:
        return _mock_complete(user)


def _mock_complete(prompt: str) -> str:
    lower = prompt.lower()
    if "service" in lower:
        return "Your vehicle is due for its next service. Book a slot at your nearest dealer for a smooth, worry-free experience."
    if "warranty" in lower:
        return "Your warranty provides comprehensive coverage. Contact the service team if you need clarification on what's included."
    if "document" in lower:
        return "Please renew your document before the expiry date to avoid any penalties or interruptions."
    return "Thank you for your message. Our team will get back to you shortly with the information you need."
