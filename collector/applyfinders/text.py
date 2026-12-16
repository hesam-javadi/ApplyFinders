from __future__ import annotations

import re
import unicodedata

from selectolax.lexbor import LexborHTMLParser as HTMLParser

_WS = re.compile(r"\s+")
MAX_DESCRIPTION = 2000


def squash(text: str | None) -> str:
    return _WS.sub(" ", text or "").strip()


def clean_html(html: str, limit: int = MAX_DESCRIPTION) -> str:
    """HTML fragment -> single-line plain text, cut to `limit` characters."""
    if not html:
        return ""
    text = squash(HTMLParser(html).text(separator=" "))
    if len(text) > limit:
        text = text[: limit - 1].rsplit(" ", 1)[0] + "…"
    return text


def fold(text: str) -> str:
    """Lowercase and strip accents, for matching: 'Doktorand*in' -> 'doktorand*in'."""
    norm = unicodedata.normalize("NFKD", text)
    return "".join(c for c in norm if not unicodedata.combining(c)).lower()
