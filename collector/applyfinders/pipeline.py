"""Steps applied to every posting after its adapter produced it."""

from __future__ import annotations

import hashlib
import re

from .adapters.base import SourceConfig
from .classify import classify
from .geo import country_from_location, to_country_code
from .models import Posting
from .text import fold, squash

_NON_ALNUM = re.compile(r"[^a-z0-9]+")
EUROPE = "EU"  # see Posting.countries


def process(p: Posting, source: SourceConfig) -> Posting:
    p.title = squash(p.title)
    p.institution = squash(p.institution) or None

    # Country: the source's own field, then location text, then the source default.
    code = to_country_code(p.country) if p.country else None
    if code is None:
        code = country_from_location(p.city) or country_from_location(p.hints.get("locations"))
    if code is None and not p.countries:
        code = to_country_code(source.defaults.get("country"))

    # Countries: normalize, keep order, make sure the main country is included.
    normalized: list[str] = []
    for c in p.countries:
        cc = c if c == EUROPE else to_country_code(c)
        if cc and cc not in normalized:
            normalized.append(cc)
    if code:
        normalized = [code] + [c for c in normalized if c != code]
    p.countries = normalized
    p.country = code or next((c for c in normalized if c != EUROPE), None)

    for name in ("institution", "city", "language"):
        if getattr(p, name) is None and source.defaults.get(name):
            setattr(p, name, source.defaults[name])

    classify(p)
    if not p.level and source.defaults.get("level"):
        p.level = list(source.defaults["level"])
    # A listing that is one discipline (e.g. jobs.ac.uk's arts PhDs): a post that
    # names no specific sub-field ("AHRC studentships", or only the area "hum")
    # is open to all of that discipline's sub-fields.
    if source.defaults.get("fields") and not any("." in f for f in p.fields):
        p.fields = list(source.defaults["fields"])
    # e.g. Swedish university portals: PhD posts there are salaried employment.
    # Only fills an unknown value; an explicit "self-funded" in the ad still wins.
    if p.funded is None and isinstance(source.defaults.get("funded"), bool):
        p.funded = source.defaults["funded"]

    p.fingerprint = fingerprint(p)
    return p


def fingerprint(p: Posting) -> str:
    """Same position on two sites -> same fingerprint (title + institution + deadline)."""
    parts = [
        _NON_ALNUM.sub("", fold(p.title)),
        _NON_ALNUM.sub("", fold(p.institution or "")),
        p.deadline.isoformat() if p.deadline else "",
    ]
    return hashlib.sha1("|".join(parts).encode()).hexdigest()
