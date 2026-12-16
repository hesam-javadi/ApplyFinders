"""Generic RSS/Atom adapter: works for any feed URL.

sources.yaml:
    - id: some-university
      adapter: rss
      params: { url: "https://example.edu/jobs/feed.xml" }
      defaults: { institution: "Example University", country: "NL" }
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator
from datetime import UTC, datetime

import feedparser

from ..models import Posting
from ..text import clean_html
from .base import Adapter, register


@register("rss")
class RssAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        url = self.source.params["url"]
        feed = feedparser.parse(self.fetcher.get_text(url))
        for entry in feed.entries:
            link = entry.get("link") or ""
            title = (entry.get("title") or "").strip()
            if not link or not title:
                continue
            ext_id = entry.get("id") or entry.get("guid") or link
            ext_id = hashlib.sha1(ext_id.encode()).hexdigest()[:16]
            if known(ext_id):
                continue
            published = entry.get("published_parsed") or entry.get("updated_parsed")
            posted_at = datetime(*published[:6], tzinfo=UTC) if published else None
            yield Posting(
                source_id=self.source.id,
                external_id=ext_id,
                url=link,
                title=title,
                institution=entry.get("author") or None,
                posted_at=posted_at,
                description=clean_html(entry.get("summary") or ""),
                hints={"categories": [t.get("term", "") for t in entry.get("tags", [])]},
            )
