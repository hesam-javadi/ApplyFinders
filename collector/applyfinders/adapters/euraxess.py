"""EURAXESS (European Commission) job search: researcher positions across Europe and beyond.

robots.txt allows /jobs/search?page=N and blocks other query strings, so we only
page through the default listing (newest first) and never use search filters.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterator
from datetime import date, datetime

from selectolax.lexbor import LexborHTMLParser as HTMLParser, LexborNode as Node

from ..models import Posting
from ..text import squash
from .base import Adapter, register

BASE = "https://euraxess.ec.europa.eu"
_JOB_HREF = re.compile(r"^/jobs/(\d+)$")


@register("euraxess")
class EuraxessAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        max_pages = int(self.source.params.get("max_pages", 3))
        for page in range(max_pages):
            url = f"{BASE}/jobs/search" + (f"?page={page}" if page else "")
            items = list(parse_listing(self.fetcher.get_text(url), self.source.id))
            fresh = [p for p in items if not known(p.external_id)]
            yield from fresh
            if not items or not fresh:
                break  # empty page, or everything here was seen in an earlier run


def parse_listing(html: str, source_id: str) -> Iterator[Posting]:
    tree = HTMLParser(html)
    for article in tree.css("article.ecl-content-item"):
        link = article.css_first("h3.ecl-content-block__title a")
        if link is None:
            continue
        m = _JOB_HREF.match(link.attributes.get("href") or "")
        if not m:
            continue  # hosting offers and other teaser types
        title = squash(link.text())

        institution = None
        posted_at = None
        for li in article.css("li.ecl-content-block__primary-meta-item"):
            text = squash(li.text())
            if text.startswith("Posted on:"):
                posted_at = _parse_day(text.removeprefix("Posted on:").strip(), "%d %B %Y")
            elif institution is None:
                institution = text or None

        country = None
        container = article.parent
        if container is not None:
            label = container.css_first(".ecl-label--highlight")
            if label is not None:
                country = squash(label.text()) or None

        desc_node = article.css_first(".ecl-content-block__description")
        research_fields = _meta_links(article, "Research-Field")
        profiles = _meta_links(article, "Researcher-Profile")
        funding = _meta_text(article, "Funding-Programme")

        yield Posting(
            source_id=source_id,
            external_id=m.group(1),
            url=BASE + m.group(0),
            title=title,
            institution=institution,
            country=country,
            deadline=_deadline(article),
            posted_at=datetime.combine(posted_at, datetime.min.time()) if posted_at else None,
            description=squash(desc_node.text()) if desc_node else "",
            hints={
                "categories": research_fields,
                "researcher_profiles": profiles,
                "funding_programme": funding,
                "locations": _meta_text(article, "Work-Locations"),
            },
        )


def _meta_block(article: Node, name: str) -> Node | None:
    return article.css_first(f'div[class*="id-{name} "] .ecl-text-standard')


def _meta_links(article: Node, name: str) -> list[str]:
    block = _meta_block(article, name)
    if block is None:
        return []
    return [t for a in block.css("a") if (t := squash(a.text()))]


def _meta_text(article: Node, name: str) -> str | None:
    block = _meta_block(article, name)
    return (squash(block.text()) or None) if block else None


def _deadline(article: Node) -> date | None:
    block = _meta_block(article, "Application-Deadline")
    node = block.css_first("time") if block else None
    if node is None:
        return None
    # Prefer the displayed local date ("31 Jan 2027 - 23:59 (Europe/Madrid)");
    # the datetime attribute is UTC and can fall on the previous day.
    shown = squash(node.text()).split(" - ")[0]
    parsed = _parse_day(shown, "%d %b %Y")
    if parsed:
        return parsed
    iso = node.attributes.get("datetime") or ""
    try:
        return datetime.fromisoformat(iso).date()
    except ValueError:
        return None


def _parse_day(text: str, fmt: str) -> date | None:
    try:
        return datetime.strptime(text, fmt).date()
    except ValueError:
        return None
