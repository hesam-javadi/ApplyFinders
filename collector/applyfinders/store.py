"""Remembers what earlier runs already saw, so each run reports only new postings."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from pathlib import Path

from .models import Posting

_SCHEMA = """
CREATE TABLE IF NOT EXISTS seen (
    key TEXT PRIMARY KEY,            -- source_id:external_id
    fingerprint TEXT NOT NULL,
    first_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS seen_fingerprint ON seen(fingerprint);
"""


class SeenStore:
    def __init__(self, path: str | Path):
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(path))
        self._db.executescript(_SCHEMA)

    def close(self) -> None:
        self._db.close()

    def known(self, source_id: str, external_id: str) -> bool:
        row = self._db.execute(
            "SELECT 1 FROM seen WHERE key = ?", (f"{source_id}:{external_id}",)
        ).fetchone()
        return row is not None

    def is_duplicate(self, p: Posting) -> bool:
        """Same fingerprint already stored under another source/id."""
        row = self._db.execute(
            "SELECT 1 FROM seen WHERE fingerprint = ? AND key != ?", (p.fingerprint, p.key)
        ).fetchone()
        return row is not None

    def add(self, p: Posting) -> None:
        self._db.execute(
            "INSERT OR IGNORE INTO seen(key, fingerprint, first_seen) VALUES (?, ?, ?)",
            (p.key, p.fingerprint, datetime.now(UTC).isoformat(timespec="seconds")),
        )

    def commit(self) -> None:
        self._db.commit()
