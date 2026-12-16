"""Sends new postings to the bot's /ingest endpoint (Cloudflare Worker)."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from .http import USER_AGENT

BATCH_SIZE = 50  # the Worker accepts up to 100; 50 keeps each request small
MAX_DESCRIPTION = 1000


class IngestError(Exception):
    pass


@dataclass
class IngestTotals:
    sent: int = 0
    inserted: int = 0
    queued: int = 0
    responses: list[dict[str, Any]] = field(default_factory=list)


def send(
    url: str,
    secret: str,
    postings: list[dict[str, Any]],
    health: list[dict[str, Any]],
    client: httpx.Client | None = None,
    retries: int = 3,
) -> IngestTotals:
    """Posts postings in batches, then the per-source health report.

    Raises IngestError if any batch can't be delivered, so the caller can avoid
    marking those postings as seen.
    """
    own = client is None
    client = client or httpx.Client(timeout=60)
    totals = IngestTotals()
    headers = {"Authorization": f"Bearer {secret}", "User-Agent": USER_AGENT}
    try:
        trimmed = [{**p, "description": (p.get("description") or "")[:MAX_DESCRIPTION]} for p in postings]
        batches = [trimmed[i : i + BATCH_SIZE] for i in range(0, len(trimmed), BATCH_SIZE)]
        for batch in batches:
            reply = _post(client, url, headers, {"postings": batch}, retries)
            totals.sent += len(batch)
            totals.inserted += reply.get("inserted", 0)
            totals.queued += reply.get("queued", 0)
            totals.responses.append(reply)
        totals.responses.append(_post(client, url, headers, {"postings": [], "health": health}, retries))
    finally:
        if own:
            client.close()
    return totals


def _post(client: httpx.Client, url: str, headers: dict, body: dict, retries: int) -> dict[str, Any]:
    last: Exception | None = None
    for attempt in range(retries + 1):
        try:
            resp = client.post(url, json=body, headers=headers)
            if resp.status_code == 401:
                raise IngestError("401 unauthorized: INGEST_SECRET doesn't match the Worker's")
            if resp.status_code >= 500 or resp.status_code == 429:
                last = IngestError(f"HTTP {resp.status_code}: {resp.text[:200]}")
            elif resp.status_code >= 400:
                raise IngestError(f"HTTP {resp.status_code}: {resp.text[:200]}")
            else:
                return resp.json()
        except httpx.TransportError as e:
            last = e
        if attempt < retries:
            time.sleep(2 * (attempt + 1))
    raise IngestError(f"giving up after {retries + 1} attempts: {last}")
