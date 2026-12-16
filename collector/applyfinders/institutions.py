"""Institution name -> country, via ROR (Research Organization Registry).

ROR is a free, open registry of research organisations. Its affiliation matcher
handles official and native-language names ("SVEUCILISTE U ZADRU" -> University
of Zadar, HR). https://ror.readme.io/docs/affiliation-matching-api
"""

from __future__ import annotations

import json
import logging
from urllib.parse import quote

from .adapters.base import TextFetcher

log = logging.getLogger(__name__)

API = "https://api.ror.org/v2/organizations?affiliation="


class RorResolver:
    def __init__(self, fetcher: TextFetcher, min_score: float = 0.9):
        self.fetcher = fetcher
        self.min_score = min_score
        self._cache: dict[str, str | None] = {}

    def country(self, name: str) -> str | None:
        """ISO alpha-2 country of the best match, or None if unsure or unreachable."""
        key = name.strip().upper()
        if not key:
            return None
        if key not in self._cache:
            self._cache[key] = self._lookup(key)
        return self._cache[key]

    def _lookup(self, name: str) -> str | None:
        try:
            data = json.loads(self.fetcher.get_text(API + quote(name)))
        except Exception as e:  # one failed lookup must not break the source
            log.warning("ROR lookup failed for %r: %s", name, e)
            return None
        items = data.get("items") or []
        best = next((i for i in items if i.get("chosen")), None)
        if best is None and items and (items[0].get("score") or 0) >= self.min_score:
            best = items[0]
        if best is None:
            return None
        for loc in best.get("organization", {}).get("locations", []):
            code = (loc.get("geonames_details") or {}).get("country_code")
            if code:
                return code.upper()
        return None
