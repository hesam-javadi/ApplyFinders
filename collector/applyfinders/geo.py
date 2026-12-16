"""Country names / cities -> ISO 3166-1 alpha-2 codes."""

from __future__ import annotations

import re

import pycountry

from .text import fold

ALIASES = {
    "uk": "GB", "u.k.": "GB", "united kingdom": "GB", "great britain": "GB", "britain": "GB",
    "england": "GB", "scotland": "GB", "wales": "GB", "northern ireland": "GB",
    "usa": "US", "u.s.a.": "US", "us": "US", "u.s.": "US", "united states": "US",
    "united states of america": "US", "america": "US",
    "turkey": "TR", "turkiye": "TR",
    "czech republic": "CZ", "czechia": "CZ",
    "russia": "RU", "south korea": "KR", "korea": "KR", "republic of korea": "KR",
    "north korea": "KP", "iran": "IR", "syria": "SY", "vietnam": "VN", "laos": "LA",
    "taiwan": "TW", "hong kong": "HK", "macau": "MO", "macao": "MO",
    "the netherlands": "NL", "netherlands": "NL", "holland": "NL",
    "moldova": "MD", "bolivia": "BO", "venezuela": "VE", "tanzania": "TZ",
    "ivory coast": "CI", "cote d'ivoire": "CI", "palestine": "PS", "kosovo": "XK",
    "brunei": "BN", "cape verde": "CV", "eswatini": "SZ", "swaziland": "SZ",
    "uae": "AE", "united arab emirates": "AE", "vatican": "VA",
}

# Cities that often appear alone in a "Location" field. Extend as needed.
CITIES = {
    "dublin": "IE", "cork": "IE", "galway": "IE", "limerick": "IE", "maynooth": "IE",
    "singapore": "SG", "hong kong": "HK", "doha": "QA", "dubai": "AE", "abu dhabi": "AE",
    "sharjah": "AE", "riyadh": "SA", "jeddah": "SA", "thuwal": "SA",
    "amsterdam": "NL", "delft": "NL", "eindhoven": "NL", "leiden": "NL", "utrecht": "NL",
    "groningen": "NL", "rotterdam": "NL", "nijmegen": "NL",
    "paris": "FR", "berlin": "DE", "munich": "DE", "zurich": "CH", "geneva": "CH",
    "lausanne": "CH", "vienna": "AT", "copenhagen": "DK", "stockholm": "SE",
    "oslo": "NO", "helsinki": "FI", "brussels": "BE", "leuven": "BE", "madrid": "ES",
    "barcelona": "ES", "lisbon": "PT", "rome": "IT", "milan": "IT",
    "sydney": "AU", "melbourne": "AU", "toronto": "CA", "montreal": "CA", "vancouver": "CA",
}


def to_country_code(text: str | None) -> str | None:
    """'Spain' / 'ES' / 'Türkiye' / 'United Kingdom' -> 'ES' / 'ES' / 'TR' / 'GB'."""
    if not text:
        return None
    key = fold(text).strip().strip(".")
    if not key:
        return None
    if key in ALIASES:
        return ALIASES[key]
    try:
        return pycountry.countries.lookup(text.strip()).alpha_2
    except LookupError:
        pass
    try:
        return pycountry.countries.lookup(key).alpha_2
    except LookupError:
        return None


def country_from_location(text: str | None) -> str | None:
    """Find a country in free text like 'Coventry, University of Warwick' or 'Dublin, Ireland'."""
    if not text:
        return None
    parts = [p.strip() for p in re.split(r"[,;/|()\-–]", text) if p.strip()]
    for part in reversed(parts):  # the country is usually last
        if len(part) <= 3 and not part.isupper():
            continue  # avoid treating "de", "in" etc. as country codes
        code = to_country_code(part)
        if code:
            return code
    folded = fold(text)
    for city, code in CITIES.items():
        if re.search(rf"\b{re.escape(city)}\b", folded):
            return code
    return None
