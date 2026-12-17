from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from typing import Any

# Levels a posting can have. Keep in sync with the bot's profile options.
LEVELS = ("masters", "phd", "postdoc", "ra", "faculty", "scholarship")


@dataclass
class Posting:
    """One position, in the same shape whatever source it came from."""

    source_id: str
    external_id: str
    url: str
    title: str
    institution: str | None = None
    country: str | None = None  # ISO 3166-1 alpha-2, e.g. "DE"; the main one
    # Every country the position or programme runs in (Erasmus Mundus: 2–4).
    # "EU" means "several European countries, not known which".
    countries: list[str] = field(default_factory=list)
    city: str | None = None
    level: list[str] = field(default_factory=list)
    # Taxonomy codes, e.g. "cs.ml"; "all" = open to every field.
    fields: list[str] = field(default_factory=list)
    keywords: list[str] = field(default_factory=list)
    funded: bool | None = None
    language: str | None = None
    deadline: date | None = None
    posted_at: datetime | None = None
    description: str = ""
    fingerprint: str = ""
    # What an applicant needs beyond the basics, in the page's own language:
    # keys from details.DETAIL_KEYS (funding, tuition, requirements, how_to_apply...).
    details: dict[str, str] = field(default_factory=dict)
    # Source-provided hints the classifier can use (e.g. EURAXESS "R1" profile,
    # the source's own discipline names). Not sent to the bot. hints["drop"] = True
    # means "seen, but not worth sending" (closed, not open to this bot's users...).
    hints: dict[str, Any] = field(default_factory=dict)

    @property
    def key(self) -> str:
        return f"{self.source_id}:{self.external_id}"

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d.pop("hints")
        for k in ("deadline", "posted_at"):
            if d[k] is not None:
                d[k] = d[k].isoformat()
        return d
