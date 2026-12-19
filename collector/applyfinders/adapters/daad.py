"""DAAD International Programmes (Germany): ~1,800 Master's programmes taught
in English or German, with application periods, tuition, living costs,
funding, admission and language requirements, and where to apply.

The list comes from the JSON the DAAD search page itself loads; each
programme's detail page is read once per application round for its details.
www2.daad.de had no robots.txt when this was written (404, everything allowed).
Since 2026-12-18 the whole host answers 503 with a maintenance page ("further
information from 4 January 2027"), robots.txt included, so the fetcher treats
the site as off-limits and runs log SiteUnavailable. Nothing to change here:
the source resumes by itself once DAAD is back. If it comes back with a real
robots.txt, check that /deutschland/studienangebote/international-programmes/
is still allowed.

A programme's id includes its listed deadline text, so when DAAD lists the next
round the programme is read again and sent again. Programmes with no deadline
(rolling admission) or no deadline still ahead are remembered and skipped.

sources.yaml:
    - id: daad
      adapter: daad
      params: { max_details: 60 }   # detail pages read per run (2 s apart)
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Iterator
from datetime import date
from urllib.parse import urlencode

from .. import details as detail_parser
from ..models import Posting
from ..text import squash
from .base import Adapter, register

BASE = "https://www2.daad.de"
SEARCH = BASE + "/deutschland/studienangebote/international-programmes/api/solr/en/search.json"
MASTERS = 2
PAGE_SIZE = 100


@register("daad")
class DaadAdapter(Adapter):
    def __init__(self, source, fetcher, today: date | None = None):
        super().__init__(source, fetcher)
        self.today = today or date.today()

    def fetch(self, known: Callable[[str], bool]) -> Iterator[Posting]:
        budget = int(self.source.params.get("max_details", 60))
        max_pages = int(self.source.params.get("max_pages", 30))
        for page in range(max_pages):
            query = urlencode({"degree[]": MASTERS, "limit": PAGE_SIZE, "offset": page * PAGE_SIZE, "sort": 4})
            data = json.loads(self.fetcher.get_text(f"{SEARCH}?{query}"))
            courses = data.get("courses") or []
            for course in courses:
                ext_id = external_id(course)
                if known(ext_id):
                    continue
                listed = squash(course.get("applicationDeadline") or "")
                if not listed or "no deadline" in listed.lower():
                    yield _posting(course, ext_id, self.source.id, drop=True)  # remember, don't send
                    continue
                if budget <= 0:
                    continue  # read in a later run
                budget -= 1
                try:
                    html = self.fetcher.get_text(BASE + course["link"])
                except Exception:
                    continue  # retried next run
                yield parse_detail(course, ext_id, html, self.today, self.source.id)
            if len(courses) < PAGE_SIZE or budget <= 0:
                break


def external_id(course: dict) -> str:
    round_ = hashlib.sha1((course.get("applicationDeadline") or "").encode()).hexdigest()[:8]
    return f"{course['id']}-{round_}"


def parse_detail(course: dict, ext_id: str, html: str, today: date, source_id: str = "daad") -> Posting:
    found = detail_parser.useful(detail_parser.extract(html))
    deadline = None
    if note := found.get("deadline_note"):
        deadline = detail_parser.find_deadline(note, today, near_words=False)
    labels = {s.heading.lower(): s.text for s in detail_parser.sections(html)}
    degree = squash(labels.get("degree", "").split("\n")[0]).lstrip("• ")
    teaching = squash(labels.get("teaching language", "") or ", ".join(course.get("languages") or []))
    if teaching:
        found["language"] = detail_parser.cut(f"Teaching language: {teaching}\n{found.get('language', '')}")
    if fees := course.get("tuitionFees"):
        found.setdefault("tuition", fees)
    p = _posting(course, ext_id, source_id, drop=deadline is None)
    p.deadline = deadline
    p.details = detail_parser.merge(found, {
        "start": course.get("beginning") or "",
        "duration": course.get("programmeDuration") or "",
    })
    if degree:
        p.title = f"{degree}: {p.title}"
    return p


def _posting(course: dict, ext_id: str, source_id: str, drop: bool) -> Posting:
    subject = course.get("subject") or ""
    return Posting(
        source_id=source_id,
        external_id=ext_id,
        url=BASE + course["link"],
        title=squash(course.get("courseName") or course.get("courseNameShort") or ""),
        institution=squash(course.get("academy") or "") or None,
        country="DE",
        city=course.get("city") or None,
        level=["masters"],
        description=squash(f"{subject}. {course.get('courseName') or ''}. {course.get('tuitionFees') or ''}"),
        details={"deadline_note": squash(course.get("applicationDeadline") or "")},
        hints={"categories": [subject] if subject else [], "drop": drop},
    )
