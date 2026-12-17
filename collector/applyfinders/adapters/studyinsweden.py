"""Study in Sweden (Swedish Institute): scholarships for studying in Sweden,
mostly at Master's level. The page embeds all of them as JSON (__NEXT_DATA__).

Each scholarship lists which applicant nationalities may apply. With
params.applicant_country (e.g. IR), only scholarships open to that country
are kept: no restriction, the country itself, or its group ("Not in European
Union", "EEA", ...).
"""

from __future__ import annotations

import html as htmllib
import json
import re
from datetime import date
from collections.abc import Callable, Iterator

from .. import details as detail_parser
from ..models import Posting
from ..text import squash
from .base import Adapter, register

URL = "https://studyinsweden.se/scholarships/"
_NEXT = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
EU_MEMBERS = {
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT",
    "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
}


@register("studyinsweden")
class StudyInSwedenAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        applicant = (self.source.params.get("applicant_country") or "").upper() or None
        today = date.today()
        follow = int(self.source.params.get("follow_links", 1))
        for p in parse(self.fetcher.get_text(URL), self.source.id, applicant):
            if known(p.external_id):
                continue
            if self.source.params.get("read_sites", True):
                found, p.deadline = detail_parser.read_site(self.fetcher, p.url, today, follow)
                p.details = detail_parser.merge(found, p.details)
            yield p


def parse(page: str, source_id: str, applicant: str | None) -> Iterator[Posting]:
    m = _NEXT.search(page)
    if not m:
        raise ValueError("no __NEXT_DATA__ on the page (layout changed?)")
    props = json.loads(m.group(1))["props"]["pageProps"]
    regions = {r["id"]: r for r in props["appProps"]["regions"]}

    for s in props["scholarships"]:
        if applicant and not _eligible(s.get("regions") or [], regions, applicant):
            continue
        acf = s.get("acf") or {}
        title = squash(htmllib.unescape(acf.get("name") or s["title"]["rendered"]))
        link = (acf.get("link") or {}).get("url") or s.get("link")
        if not title or not link:
            continue
        uni = acf.get("university")
        institution = uni.get("post_title") if isinstance(uni, dict) else None
        kind = (acf.get("scholarship_type") or {}).get("name")
        allowed = [regions[i]["name"] for i in s.get("regions") or [] if i in regions]
        description = " ".join(filter(None, [
            f"{kind}." if kind else None,
            f"Who can apply: {', '.join(allowed[:12])}." if allowed else "Open to all nationalities.",
        ]))
        yield Posting(
            source_id=source_id,
            external_id=str(s["id"]),
            url=link.split("#:~:")[0],  # drop text-fragment highlights
            title=title,
            institution=institution or "Swedish Institute / Study in Sweden",
            country="SE",
            level=["scholarship"],
            fields=["all"],  # stays "all" unless the title names a field
            funded=True,
            description=description,
            details={"eligibility": ", ".join(allowed[:30]) if allowed else "All nationalities"},
        )


def _eligible(region_ids: list[int], regions: dict[int, dict], applicant: str) -> bool:
    if not region_ids:
        return True
    group = "European Union" if applicant in EU_MEMBERS else "Not in European Union"
    for rid in region_ids:
        r = regions.get(rid) or {}
        if r.get("slug", "").upper() == applicant or r.get("name") == group:
            return True
    return False
