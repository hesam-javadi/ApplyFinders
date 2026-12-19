"""Any job board with a sitemap of job pages that carry schema.org JobPosting.

Works for sites whose RSS or search pages are off-limits but whose sitemaps and
job pages robots.txt allows (e.g. Nature Careers, /naturecareers/job/<id>/, and Times Higher Education
unijobs, /unijobs/listing/<id>/; both run on the Madgex platform).

sources.yaml:
    - id: nature-careers
      adapter: sitemap_jobposting
      params:
        sitemap: https://www.nature.com/naturecareers/sitemap2-1.xml
        url_pattern: '/naturecareers/job/(\\d+)/'   # group 1 = stable job id
        max_new: 40                                 # job pages fetched per run

Newest first: URLs are ordered by the numeric id in url_pattern (higher = newer
on Madgex), so a run fetches the newest unseen jobs and the rest wait.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Callable, Iterator
from xml.etree import ElementTree

from ..http import BlockedByRobots, SiteUnavailable
from ..jsonld import find_job_postings, summarize
from ..models import Posting
from .base import Adapter, register

_NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


@register("sitemap_jobposting")
class SitemapJobPostingAdapter(Adapter):
    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        params = self.source.params
        pattern = re.compile(params["url_pattern"])
        max_new = int(params.get("max_new", 40))

        urls = job_urls(self.fetcher.get_text(params["sitemap"]), pattern)
        fetched = 0
        for job_id, url in urls:
            if known(job_id):
                continue
            if fetched >= max_new:
                break
            fetched += 1
            try:
                html = self.fetcher.get_text(url)
            except (BlockedByRobots, SiteUnavailable):
                raise
            except Exception:
                # One job page failing (a 502, a removed ad) must not stop the
                # rest of the run; it is not marked seen, so it is tried again.
                continue
            posting = parse_job_page(html, url, job_id, self.source.id)
            if posting:
                yield posting


def job_urls(sitemap_xml: str, pattern: re.Pattern[str]) -> list[tuple[str, str]]:
    """(job_id, url) for matching URLs, newest (highest numeric id) first."""
    root = ElementTree.fromstring(sitemap_xml.encode())
    out: list[tuple[str, str]] = []
    for loc in root.iter(f"{_NS}loc"):
        url = (loc.text or "").strip()
        m = pattern.search(url)
        if not m:
            continue
        job_id = m.group(1) if m.groups() else hashlib.sha1(url.encode()).hexdigest()[:16]
        out.append((job_id, url))
    out.sort(key=lambda x: int(x[0]) if x[0].isdigit() else 0, reverse=True)
    return out


def parse_job_page(html: str, url: str, job_id: str, source_id: str) -> Posting | None:
    jobs = find_job_postings(html)
    if not jobs:
        return None
    s = summarize(jobs[0])
    if not s["title"]:
        return None
    return Posting(
        source_id=source_id,
        external_id=job_id,
        url=url,
        title=s["title"],
        institution=s["institution"],
        country=s["countries"][0] if s["countries"] else None,
        countries=s["countries"],
        city=s["city"],
        deadline=s["deadline"],
        posted_at=s["posted_at"],
        description=s["description"],
        details=s["details"],
        hints={"salary": s["salary"]},
    )
