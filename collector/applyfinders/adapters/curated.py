"""Hand-maintained list of programmes or scholarships (curated.yaml).

For things no site publishes in a machine-readable way, typically Master's
programmes and scholarships with a yearly application round. Each entry becomes
a posting; when you update an entry's deadline for the next round, its
fingerprint changes and subscribers are notified again.

Entries without a deadline are "watched": every run reads the official page
(plus one same-site admission/scholarship page) and sends the entry when the
page shows a deadline still ahead, with the details found there. A new round
(a new date on the page) is sent again.

Entries with a deadline are sent as written: check it on the official page,
users see it as-is.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator
from datetime import date
from pathlib import Path

import yaml

from .. import details as detail_parser
from ..models import Posting
from .base import Adapter, register

DEFAULT_FILE = Path(__file__).resolve().parent.parent.parent / "curated.yaml"


@register("curated")
class CuratedAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        path = Path(self.source.params.get("file") or DEFAULT_FILE)
        today = date.today()
        for p in load(path.read_text(encoding="utf-8"), self.source.id):
            if p.deadline is None:
                try:
                    found, p.deadline = detail_parser.read_site(self.fetcher, p.url, today, follow=1)
                except Exception:
                    continue
                if p.deadline is None:
                    continue  # no round open yet; checked again next run
                p.external_id = external_id(p.url, p.deadline)
                p.details = detail_parser.merge(p.details, found)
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
        yield Posting(
            source_id=source_id,
            external_id=external_id(e["url"], deadline),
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
            details={k: str(v) for k, v in (e.get("details") or {}).items() if k in detail_parser.DETAIL_KEYS},
        )


def external_id(url: str, deadline: date | None) -> str:
    """Includes the deadline, so a new round is a new posting."""
    return hashlib.sha1(f"{url}|{deadline or ''}".encode()).hexdigest()[:16]
