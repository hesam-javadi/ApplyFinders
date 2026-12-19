"""WordPress scholarship blogs (Opportunity Desk, Opportunities for Youth...).

Their category feeds tag each post with the study level ("Masters/Postgraduate",
"PhD") and with the regions whose citizens may apply ("Asia", "Middle East and
North Africa"). That is enough to keep Master's and PhD scholarships open to this
bot's users and to drop undergraduate-only posts, jobs and region-limited calls.

Feeds carry 10 posts per page; older pages are <feed>?paged=N.

sources.yaml:
    - id: opportunitydesk
      adapter: wp_scholarships
      params:
        feed: https://opportunitydesk.org/category/fellowships-and-scholarships/feed/
        max_pages: 2
        levels: {"Masters/Postgraduate": masters, "PhD/Postdoctoral": phd}
        # Every category that names an applicant region, and the ones our users are in.
        regions: [Africa, America, Asia, Europe, Australia and Oceania]
        eligible_regions: [Asia]
        # Roundup posts ("10 Scholarship Opportunities Currently Open"), skipped.
        skip_titles: ["opportunities currently open", "closing soon"]
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Callable, Iterator
from datetime import UTC, date, datetime

import feedparser

from .. import details as detail_parser
from ..models import Posting
from ..text import clean_html, fold
from .base import Adapter, register

# "Deadline: December 31, 2026" near the top of a post.
_DEADLINE = re.compile(r"(?<![a-z])(deadline|apply by|applications close)\W{0,3}(.{0,60})")
_FULLY_FUNDED = re.compile(r"fully[ -]funded|full scholarship|full tuition")


@register("wp_scholarships")
class WpScholarshipsAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        params = self.source.params
        feed = params["feed"]
        max_pages = int(params.get("max_pages", 2))
        rules = Rules.from_params(params)
        today = date.today()
        for page in range(1, max_pages + 1):
            sep = "&" if "?" in feed else "?"
            xml = self.fetcher.get_text(feed + (f"{sep}paged={page}" if page > 1 else ""))
            entries = feedparser.parse(xml).entries
            fresh = 0
            for entry in entries:
                p = parse_entry(entry, self.source.id, rules, today)
                if p is None or known(p.external_id):
                    continue
                fresh += 1
                yield p
            if not entries or not fresh:
                break


class Rules:
    def __init__(self, levels: dict[str, str], regions: set[str], eligible: set[str], skip: list[str]):
        self.levels = levels
        self.regions = regions
        self.eligible = eligible
        self.skip = skip

    @classmethod
    def from_params(cls, params: dict) -> Rules:
        return cls(
            levels={fold(k): v for k, v in (params.get("levels") or {}).items()},
            regions={fold(r) for r in params.get("regions") or []},
            eligible={fold(r) for r in params.get("eligible_regions") or []},
            skip=[fold(s) for s in params.get("skip_titles") or []],
        )


def parse_entry(entry, source_id: str, rules: Rules, today: date) -> Posting | None:
    link = entry.get("link") or ""
    title = (entry.get("title") or "").strip()
    if not link or not title:
        return None
    categories = [t.get("term", "").strip() for t in entry.get("tags", []) if t.get("term")]
    folded = {fold(c) for c in categories}
    html = (entry.get("content") or [{}])[0].get("value") or entry.get("summary") or ""
    text = clean_html(html, limit=4000)

    levels = sorted({lvl for c, lvl in rules.levels.items() if c in folded})
    regions = folded & rules.regions
    deadline, passed = _deadline(text, today)

    drop = (
        not levels  # undergraduate only, a job, a contest...
        or bool(rules.eligible and regions and not regions & rules.eligible)
        or any(s in fold(title) for s in rules.skip)
        or passed
    )
    details = detail_parser.useful(detail_parser.extract(html)) if "<" in html else {}
    guid = entry.get("id") or link
    return Posting(
        source_id=source_id,
        external_id=hashlib.sha1(guid.encode()).hexdigest()[:16],
        url=link,
        title=title,
        level=[*levels, "scholarship"],
        # Open to every field unless the title names one (the classifier decides).
        fields=["all"],
        funded=True if _FULLY_FUNDED.search(fold(title)) else None,
        deadline=deadline,
        posted_at=_published(entry),
        description=text[:1500],
        details=details,
        hints={"categories": categories, "drop": drop},
    )


def _deadline(text: str, today: date) -> tuple[date | None, bool]:
    """(deadline still ahead, whether the stated deadline has passed)."""
    m = _DEADLINE.search(fold(text[:600]))
    if m:
        window = m.group(2)
        if d := detail_parser.find_deadline(window, today, near_words=False):
            return d, False
        if detail_parser.find_dates(window, today):
            return None, True
    return detail_parser.find_deadline(text, today), False


def _published(entry) -> datetime | None:
    t = entry.get("published_parsed") or entry.get("updated_parsed")
    return datetime(*t[:6], tzinfo=UTC) if t else None
