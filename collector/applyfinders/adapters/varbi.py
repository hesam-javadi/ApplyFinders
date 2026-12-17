"""Varbi (recruitment platform used by most Swedish universities).

The RSS feed (https://<org>.varbi.com/what:rssfeed/) lists the ads but not their
deadlines, so each new ad's English page is fetched once for its
"Last application date" (shown like "15.Jan.2027").

sources.yaml:
    - id: varbi-kth
      adapter: varbi
      params: { org: kth, max_details: 40 }
      defaults: { institution: "KTH Royal Institute of Technology", country: SE, funded: true }
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterator
from datetime import date, datetime

from .. import details as detail_parser
from ..models import Posting
from .base import register
from .rss import RssAdapter

_DEADLINE = re.compile(
    r"Last application date\s*(?:<[^>]+>\s*)*(\d{1,2})\.\s*([A-Za-z]{3})[a-z]*\.?\s*(\d{4})",
    re.I,
)
_DEADLINE_SV = re.compile(r"Sista ansökningsdag\s*(?:<[^>]+>\s*)*(\d{4}-\d{2}-\d{2})", re.I)


@register("varbi")
class VarbiAdapter(RssAdapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        org = self.source.params["org"]
        self.source.params = {**self.source.params, "url": f"https://{org}.varbi.com/what:rssfeed/"}
        budget = int(self.source.params.get("max_details", 40))
        for p in super().fetch(known):
            if budget > 0:
                budget -= 1
                try:
                    page = self.fetcher.get_text(english_url(p.url))
                    p.deadline = parse_deadline(page)
                    p.details = detail_parser.useful(detail_parser.extract(page))
                except Exception:
                    pass  # the ad still goes out, just without a deadline
            yield p


def english_url(url: str) -> str:
    """https://kth.varbi.com/se/what:job/jobID:1/ -> https://kth.varbi.com/en/what:job/jobID:1/"""
    return re.sub(r"(https://[^/]+\.varbi\.com)/(?:[a-z]{2}/)?what:", r"\1/en/what:", url, count=1)


def parse_deadline(html: str) -> date | None:
    """English ads: "Last application date 15.Jan.2027". Swedish ads (even on the
    /en/ page): "Sista ansökningsdag 2027-01-11"."""
    if m := _DEADLINE.search(html):
        day, month, year = m.groups()
        try:
            return datetime.strptime(f"{day} {month[:3].title()} {year}", "%d %b %Y").date()
        except ValueError:
            pass
    if m := _DEADLINE_SV.search(html):
        try:
            return date.fromisoformat(m.group(1))
        except ValueError:
            return None
    return None
