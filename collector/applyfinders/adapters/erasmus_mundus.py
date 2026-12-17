"""Erasmus Mundus Joint Masters (EACEA catalogue): EU-funded Master's programmes
run by consortia of universities in several countries, with full scholarships.

Two inputs, both allowed by robots.txt:
- The catalogue pages (~10 x 20 programmes): every programme currently listed.
- The RSS feed: only the newest 30, but with subject areas and partner
  universities, whose countries are looked up in ROR.

Programmes outside the RSS get countries=["EU"] ("several European countries").
The catalogue's country filter only works in the browser, and the Erasmus+
project pages refuse bots, so there is no other source for their countries.

Each consortium sets its own deadline (usually October-February) on its own
website, so each new programme's site is read once (plus up to two same-site
pages about admission / scholarships) for the next deadline, scholarship terms,
requirements and how to apply. Sites that refuse bots keep only the basics.
"""

from __future__ import annotations

import hashlib
import re
from datetime import date
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field

import feedparser
from selectolax.lexbor import LexborHTMLParser as HTMLParser

from .. import details as detail_parser
from ..institutions import RorResolver
from ..models import Posting
from ..text import squash
from .base import Adapter, register

CATALOGUE = "https://www.eacea.ec.europa.eu/scholarships/erasmus-mundus-catalogue_en"
RSS = "https://www.eacea.ec.europa.eu/node/253/rss_en"
_PROJECT_ID = re.compile(r"/projects/search/details/(\d+)")
_CODE_SUFFIX = re.compile(r"\s*\([A-Z]{2,6}\)\s*$")  # "Psycology (PSY)" -> "Psycology"
EM_FUNDING = (
    "Erasmus Mundus Joint Master scholarships (EU-funded, for the best-ranked applicants) cover "
    "the participation costs (tuition), travel and installation, and a monthly allowance "
    "(EUR 1,400 in the 2021-2027 programme) for the whole programme."
)


@dataclass
class Programme:
    title: str
    url: str
    project_url: str | None
    subjects: list[str] = field(default_factory=list)
    duration: str | None = None
    universities: list[str] = field(default_factory=list)

    @property
    def external_id(self) -> str:
        if self.project_url and (m := _PROJECT_ID.search(self.project_url)):
            return m.group(1)
        return hashlib.sha1(self.url.encode()).hexdigest()[:16]


@register("erasmus_mundus")
class ErasmusMundusAdapter(Adapter):
    def __init__(self, source, fetcher, resolver: RorResolver | None = None, today: date | None = None):
        super().__init__(source, fetcher)
        self.resolver = resolver or RorResolver(fetcher)
        self.today = today or date.today()

    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        details = {p.url: p for p in parse_rss(self.fetcher.get_text(RSS))}
        max_pages = int(self.source.params.get("max_pages", 12))
        for page in range(max_pages):
            url = CATALOGUE + (f"?page={page}" if page else "")
            programmes = parse_catalogue(self.fetcher.get_text(url))
            fresh = [p for p in programmes if not known(p.external_id)]
            for prog in fresh:
                yield self._posting(details.get(prog.url, prog))
            if not programmes or not fresh:
                break

    def _posting(self, prog: Programme) -> Posting:
        countries: list[str] = []
        for uni in prog.universities:
            code = self.resolver.country(uni)
            if code and code not in countries:
                countries.append(code)
        if not countries:
            countries = ["EU"]
        parts = ["Erasmus Mundus Joint Master: EU-funded scholarships cover tuition, travel and living costs."]
        if prog.duration:
            parts.append(f"Duration: {prog.duration}.")
        if prog.universities:
            parts.append("Partner universities: " + "; ".join(u.title() for u in prog.universities) + ".")
        details: dict[str, str] = {}
        deadline = None
        if self.source.params.get("read_sites", True):
            follow = int(self.source.params.get("follow_links", 2))
            details, deadline = detail_parser.read_site(self.fetcher, prog.url, self.today, follow)
        details = detail_parser.merge(details, {"funding": EM_FUNDING, "duration": prog.duration or ""})
        return Posting(
            source_id=self.source.id,
            external_id=prog.external_id,
            url=prog.url,
            title=prog.title,
            deadline=deadline,
            details=details,
            institution="Erasmus Mundus consortium",
            countries=countries,
            level=["masters", "scholarship"],
            funded=True,
            description=" ".join(parts),
            hints={"categories": prog.subjects},
        )


def parse_catalogue(html: str) -> list[Programme]:
    out = []
    for card in HTMLParser(html).css("article.ecl-card"):
        link = card.css_first(".ecl-content-block__title a")
        label = card.css_first(".ecl-link__label")
        if link is None or label is None:
            continue
        url = link.attributes.get("href") or ""
        if not url.startswith("http"):
            continue
        project = card.css_first('.ecl-content-block__description a[href*="/projects/search/details/"]')
        out.append(Programme(
            title=squash(label.text()),
            url=url,
            project_url=project.attributes.get("href") if project else None,
        ))
    return out


def parse_rss(xml: str) -> list[Programme]:
    out = []
    for e in feedparser.parse(xml).entries:
        tags = e.get("tags", [])
        by = lambda scheme: [t["term"].strip() for t in tags if t.get("scheme") == scheme and t.get("term")]  # noqa: E731
        project = re.search(r'https?://[^"<\s]*/projects/search/details/\d+', e.get("summary", ""))
        duration = by("ECTS Duration")
        out.append(Programme(
            title=squash(e.get("title", "")),
            url=e.get("link", ""),
            project_url=project.group(0) if project else None,
            subjects=[_CODE_SUFFIX.sub("", s) for s in by("Studies") + by("Thematic global")],
            duration=duration[0] if duration else None,
            universities=by("EMJMD Universities"),
        ))
    return out
