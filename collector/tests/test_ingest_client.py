import json

import httpx
import pytest

from applyfinders import ingest_client
from applyfinders.ingest_client import IngestError, send

URL = "https://bot.example/ingest"


def client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def posting(i):
    return {"source_id": "s", "external_id": str(i), "description": "x" * 5000}


def test_batches_then_health(monkeypatch):
    monkeypatch.setattr(ingest_client, "BATCH_SIZE", 2)
    bodies = []

    def handler(req: httpx.Request):
        assert req.headers["authorization"] == "Bearer s3cret"
        body = json.loads(req.content)
        bodies.append(body)
        n = len(body["postings"])
        return httpx.Response(200, json={"inserted": n, "queued": 2 * n})

    totals = send(URL, "s3cret", [posting(i) for i in range(5)], [{"source_id": "s", "items": 5}],
                  client=client(handler))
    assert [len(b["postings"]) for b in bodies] == [2, 2, 1, 0]
    assert bodies[-1]["health"] == [{"source_id": "s", "items": 5}]
    assert all(len(p["description"]) == 1000 for b in bodies for p in b["postings"])
    assert (totals.sent, totals.inserted, totals.queued) == (5, 5, 10)


def test_retries_server_errors(monkeypatch):
    monkeypatch.setattr(ingest_client.time, "sleep", lambda s: None)
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        return httpx.Response(503) if calls["n"] < 3 else httpx.Response(200, json={})

    send(URL, "k", [], [], client=client(handler))
    assert calls["n"] == 3


def test_wrong_secret_fails_fast():
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        return httpx.Response(401)

    with pytest.raises(IngestError, match="INGEST_SECRET"):
        send(URL, "wrong", [posting(1)], [], client=client(handler))
    assert calls["n"] == 1


def test_gives_up_after_retries(monkeypatch):
    monkeypatch.setattr(ingest_client.time, "sleep", lambda s: None)
    with pytest.raises(IngestError, match="giving up"):
        send(URL, "k", [], [], client=client(lambda req: httpx.Response(500)), retries=1)
