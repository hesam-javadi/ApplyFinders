"""Hand-maintained list of programmes or scholarships (curated.yaml).

For things no site publishes in a machine-readable way, typically Master's
programmes and scholarships with a yearly application round. Each entry becomes
a posting; when you update an entry's deadline for the next round, its
fingerprint changes and subscribers are notified again.

Only add entries you have checked on the official page: the bot shows the
deadline to users as-is.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator
from datetime import date
from pathlib import Path

import yaml

from ..models import Posting
from .base import Adapter, register

DEFAULT_FILE = Path(__file__).resolve().parent.parent.parent / "curated.yaml"


@register("curated")
class CuratedAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        path = Path(self.source.params.get("file") or DEFAULT_FILE)
        for p in load(path.read_text(encoding="utf-8"), self.source.id):
            if not known(p.external_id):
                yield p


def load(text: str, source_id: str) -> Iterator[Posting]:
    data = yaml.safe_load(text) or {}
    for i, e in enumerate(data.get("entries") or []):
        missing = [k for k in ("title", "url", "level") if not e.get(k)]
        if missing:
            raise ValueError(f"curated entry {i}: missing {', '.join(missing)}")
        deadline = e.get("deadline")
        if isinstance(deadline, str):
            deadline = date.fromisoformat(deadline)
        # The id includes the deadline, so a new round is a new posting.
        key = f"{e['url']}|{deadline or ''}"
        yield Posting(
            source_id=source_id,
            external_id=hashlib.sha1(key.encode()).hexdigest()[:16],
            url=e["url"],
            title=e["title"],
            institution=e.get("institution"),
            country=(e.get("countries") or [None])[0],
            countries=list(e.get("countries") or []),
            level=list(e["level"]),
            fields=list(e.get("fields") or []),
            funded=e.get("funded"),
            deadline=deadline,
            description=e.get("description") or "",
        )
