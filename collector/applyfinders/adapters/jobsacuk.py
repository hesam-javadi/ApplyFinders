"""jobs.ac.uk: academic jobs and PhD studentships, mostly UK, some international.

Listing sorted newest first (sortOrder=1), 25 per page. Dates on the listing have
no year ("04 Jan"), so the year is inferred relative to today.

params.path narrows the search to one discipline or job type, e.g.
"/search/creative-arts-and-design/phd" (default "/search/": everything).
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from datetime import date, datetime

from selectolax.lexbor import LexborHTMLParser as HTMLParser

from ..models import Posting
from ..text import squash
from .base import Adapter, register

BASE = "https://www.jobs.ac.uk"
PAGE_SIZE = 25


@register("jobsacuk")
class JobsAcUkAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        max_pages = int(self.source.params.get("max_pages", 3))
        path = self.source.params.get("path", "/search/")
        today = date.today()
        for page in range(max_pages):
            start = 1 + page * PAGE_SIZE
            url = f"{BASE}{path}?sortOrder=1&pageSize={PAGE_SIZE}&startIndex={start}"
            items = list(parse_listing(self.fetcher.get_text(url), self.source.id, today))
            fresh = [p for p in items if not known(p.external_id)]
            yield from fresh
            if not items or not fresh:
                break


def parse_listing(html: str, source_id: str, today: date) -> Iterator[Posting]:
    tree = HTMLParser(html)
    for card in tree.css("div.j-search-result__result[data-advert-id]"):
        text_block = card.css_first(".j-search-result__text")
        link = text_block.css_first("a") if text_block else None
        if link is None:
            continue
        href = link.attributes.get("href") or ""
        if not href.startswith("/job/"):
            continue

        department = _text(card, ".j-search-result__department")
        employer = _text(card, ".j-search-result__employer")
        location = salary = placed_raw = None
        for div in text_block.css("div"):
            t = squash(div.text())
            if t.startswith("Location:"):
                location = t.removeprefix("Location:").strip() or None
            elif t.startswith("Salary:"):
                salary = t.removeprefix("Salary:").strip() or None
            elif t.startswith("Date Placed:"):
                placed_raw = t.removeprefix("Date Placed:").strip()

        placed = infer_year(placed_raw, today, future=False) if placed_raw else None
        closes_raw = _text(card, ".j-search-result__date--blue")
        closes = infer_year(closes_raw, placed or today, future=True) if closes_raw else None

        yield Posting(
            source_id=source_id,
            external_id=card.attributes["data-advert-id"] or href,
            url=BASE + href,
            title=squash(link.text()),
            institution=employer,
            city=location,
            deadline=closes,
            posted_at=datetime.combine(placed, datetime.min.time()) if placed else None,
            hints={
                "categories": [department] if department else [],
                "location": location,
                "salary": salary,
            },
        )


def _text(node, selector: str) -> str | None:
    found = node.css_first(selector)
    return (squash(found.text()) or None) if found else None


def infer_year(day_month: str, anchor: date, future: bool) -> date | None:
    """'04 Jan' -> a full date.

    future=False: the latest such date on or before `anchor` (e.g. date placed).
    future=True: the earliest such date on or after `anchor` (e.g. closing date).
    """
    try:
        # Parse with a leap year so "29 Feb" is valid; the real year is chosen below.
        parsed = datetime.strptime(f"{day_month.strip()} 2000", "%d %b %Y")
    except ValueError:
        return None
    for year in (anchor.year - 1, anchor.year, anchor.year + 1) if future else (
        anchor.year + 1, anchor.year, anchor.year - 1
    ):
        try:
            d = date(year, parsed.month, parsed.day)
        except ValueError:  # 29 Feb in a non-leap year
            continue
        if (future and d >= anchor) or (not future and d <= anchor):
            return d
    return None
