"""Read schema.org JobPosting data from a page.

Many job boards embed it for Google for Jobs, so one parser works on any site
that does: title, employer, location, posting date and closing date.
https://schema.org/JobPosting
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime
from typing import Any

from . import details as detail_parser
from .text import clean_html, squash

_LD = re.compile(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', re.S | re.I)


def find_job_postings(html: str) -> list[dict[str, Any]]:
    """Every JobPosting object in the page's JSON-LD blocks."""
    found = []
    for block in _LD.findall(html):
        try:
            data = json.loads(block.strip())
        except json.JSONDecodeError:
            continue
        stack = data if isinstance(data, list) else [data]
        while stack:
            item = stack.pop()
            if not isinstance(item, dict):
                continue
            if "@graph" in item and isinstance(item["@graph"], list):
                stack.extend(item["@graph"])
            # A JobPosting wrapped in a WebPage (AcademicTransfer: WebPage.mainEntity).
            for key in ("mainEntity", "mainEntityOfPage"):
                inner = item.get(key)
                if isinstance(inner, (dict, list)):
                    stack.extend(inner if isinstance(inner, list) else [inner])
            kind = item.get("@type")
            if kind == "JobPosting" or (isinstance(kind, list) and "JobPosting" in kind):
                found.append(item)
    return found


def summarize(job: dict[str, Any]) -> dict[str, Any]:
    """The fields the collector uses, in plain Python types."""
    org = job.get("hiringOrganization")
    institution = org.get("name") if isinstance(org, dict) else org if isinstance(org, str) else None

    countries: list[str] = []
    city = None
    locations = job.get("jobLocation") or []
    for loc in locations if isinstance(locations, list) else [locations]:
        address = loc.get("address") if isinstance(loc, dict) else None
        if not isinstance(address, dict):
            continue
        country = address.get("addressCountry")
        if isinstance(country, dict):
            country = country.get("name") or country.get("identifier")
        if isinstance(country, str) and country.strip() and country.strip() not in countries:
            countries.append(country.strip())
        city = city or address.get("addressLocality")

    salary = job.get("baseSalary")
    salary_text = None
    if isinstance(salary, dict):
        value = salary.get("value")
        if isinstance(value, dict):
            parts = [str(value.get(k)) for k in ("minValue", "maxValue", "value") if value.get(k)]
            salary_text = " - ".join(parts) + f" {salary.get('currency') or ''}".rstrip()
    elif isinstance(salary, (str, int, float)):
        salary_text = str(salary)

    raw_description = job.get("description") or ""
    details = detail_parser.useful(detail_parser.extract(raw_description)) if "<" in raw_description else {}
    if salary_text and "funding" not in details:
        details["funding"] = salary_text
    for key, field_ in (("requirements", "qualifications"), ("requirements", "educationRequirements")):
        value = job.get(field_)
        if isinstance(value, str) and value.strip() and key not in details:
            details[key] = detail_parser.cut(clean_html(value))
    return {
        "details": details,
        "title": squash(job.get("title") or ""),
        "institution": squash(institution) or None,
        "countries": countries,
        "city": squash(city) or None,
        "deadline": _date(job.get("validThrough")),
        "posted_at": _datetime(job.get("datePosted")),
        "description": clean_html(job.get("description") or ""),
        "salary": salary_text,
    }


def _datetime(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None


def _date(value: Any) -> date | None:
    dt = _datetime(value)
    if dt:
        return dt.date()
    if isinstance(value, str):
        try:
            return date.fromisoformat(value.strip()[:10])
        except ValueError:
            return None
    return None
