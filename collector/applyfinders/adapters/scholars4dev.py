"""Scholars4Dev (scholars4dev.com): international scholarships, mostly Master's
and PhD, for students from developing countries. Each post has labelled
sections (Deadline, Study in, Target group, Scholarship value, Eligibility,
Application instructions) and categories for level, host country, eligible
nationalities, funding and "Closed".

The WordPress feed carries the full post (10 per page); older pages are
/feed/?paged=N.

sources.yaml:
    - id: scholars4dev
      adapter: scholars4dev
      params:
        max_pages: 3
        # Keep posts open to these groups (and posts that name no group).
        eligible_groups: [Any Country, Any developing country, Asians, Middle Easterners]
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator
from datetime import UTC, date, datetime

import feedparser

from .. import details as detail_parser
from ..geo import to_country_code
from ..models import Posting
from ..text import clean_html, fold
from .base import Adapter, register

FEED = "https://www.scholars4dev.com/feed/"

LEVELS = {"masters": "masters", "mba": "masters", "phd": "phd", "postdoctoral": "postdoc", "postdoc": "postdoc"}
# Categories that say who may apply. A post naming none of them is open to all.
GROUPS = {
    "any country", "any developing country", "developing countries", "international students",
    "africans", "asians", "southeast asians", "south asians", "east asians", "central asians",
    "middle easterners", "latin americans", "caribbeans", "pacific islanders", "europeans",
    "us citizens", "commonwealth citizens", "arab nationals", "west africans", "east africans",
}
SKIP = {"closed", "weekly roundup", "list of", "list of scholarships", "scholarship guides"}
REGIONS = {"europe", "asia", "africa", "americas", "oceania", "middle east", "latin america"}


@register("scholars4dev")
class Scholars4DevAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        params = self.source.params
        max_pages = int(params.get("max_pages", 3))
        eligible = {fold(g) for g in params.get("eligible_groups") or []}
        today = date.today()
        for page in range(1, max_pages + 1):
            xml = self.fetcher.get_text(FEED + (f"?paged={page}" if page > 1 else ""))
            entries = feedparser.parse(xml).entries
            fresh = 0
            for entry in entries:
                p = parse_entry(entry, self.source.id, eligible, today)
                if p is None or known(p.external_id):
                    continue
                fresh += 1
                yield p
            if not entries or not fresh:
                break


def parse_entry(entry, source_id: str, eligible: set[str], today: date) -> Posting | None:
    link = entry.get("link") or ""
    title = (entry.get("title") or "").strip()
    if not link or not title:
        return None
    categories = [t.get("term", "").strip() for t in entry.get("tags", []) if t.get("term")]
    folded = [fold(c) for c in categories]
    html = (entry.get("content") or [{}])[0].get("value") or entry.get("summary") or ""

    levels = sorted({LEVELS[c] for c in folded if c in LEVELS})
    countries = [code for c, f in zip(categories, folded) if f not in REGIONS and (code := to_country_code(c))]
    groups = {c for c in folded if c in GROUPS}

    details = detail_parser.useful(detail_parser.extract(html))
    deadline = None
    passed = False
    if note := details.get("deadline_note"):
        note = note.split("Study in")[0]
        deadline = detail_parser.find_deadline(note, today, near_words=False)
        passed = deadline is None and bool(detail_parser.find_dates(note, today))

    drop = (
        any(c in SKIP for c in folded)
        or not levels  # undergraduate-only, or a guide
        or bool(eligible and groups and not groups & eligible)
        or "applications are currently closed" in fold(html)
        or passed
    )
    guid = entry.get("id") or link
    return Posting(
        source_id=source_id,
        external_id=hashlib.sha1(guid.encode()).hexdigest()[:16],
        url=link,
        title=title,
        institution=_host(html),
        countries=countries,
        level=[*levels, "scholarship"],
        # Open to every field unless the title names one (the classifier replaces
        # "all" with the fields it finds). Without it a general scholarship reached
        # only users who picked no field.
        fields=["all"],
        funded=True if "fully funded scholarships" in folded else None,
        deadline=deadline,
        posted_at=_published(entry),
        description=clean_html(html, limit=1500),
        details=details,
        hints={"categories": categories, "drop": drop},
    )


def _host(html: str) -> str | None:
    """The first line of the post is the host institution, in italics."""
    from selectolax.lexbor import LexborHTMLParser

    em = LexborHTMLParser(html).css_first("em")
    text = em.text(strip=True) if em else ""
    return text[:150] or None


def _published(entry) -> datetime | None:
    t = entry.get("published_parsed") or entry.get("updated_parsed")
    return datetime(*t[:6], tzinfo=UTC) if t else None
