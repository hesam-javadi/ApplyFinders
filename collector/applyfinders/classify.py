"""Rule-based classification: level, fields, funding.

Works the same for every source. Patterns cover English plus common terms in
German, French, Dutch, Nordic languages, Spanish, Italian and Portuguese,
because aggregators carry non-English titles.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import yaml

from .models import Posting
from .text import fold

# --- levels ---------------------------------------------------------------

_LEVEL_PATTERNS: dict[str, str] = {
    # \w* before "doktorand" catches Nordic compounds like "industridoktorand".
    "phd": r"ph\.? ?d|doctoral|doctorate|pre-?doctoral|\w*doktorand\w*|promotionsstelle|"
    r"doctorant\w*|contrat doctoral|these de doctorat|dottorato|doctorado|predoctoral|doutoramento|"
    r"promovend\w*|promotieplaats|aio|studentship|first stage researcher|early[- ]stage researcher|"
    r"esr|doktorandtjanst|doktorgrad|stipendiat|doctoral candidate|doctoral researcher|"
    r"marie (sklodowska-)?curie doctoral network|\(r1\)",
    "postdoc": r"post-?doc\w*|post-?doctoral|recognised researcher|recognized researcher|\(r2\)|"
    r"postdoktor\w*|research fellow|investigador postdoctoral|assegno di ricerca|"
    r"chercheur postdoctoral|forskare",  # Swedish "forskare": researcher post after a PhD
    # Not "LLM": in titles it almost always means "large language model".
    "masters": r"master'?s|msc|m\.sc|mres|mphil|ll\.m|masterstudium|masterstudiengang|"
    r"master programme|master program|maestria|laurea magistrale",
    "ra": r"research assistant|research associate|research technician|research engineer|"
    r"wissenschaftliche hilfskraft|studentische hilfskraft|technician|research support|"
    r"research software (engineer|associate|developer|scientist)|"
    r"forskningsamanuens\w*|forskningsassistent\w*|forskningsingenjor\w*|laboratorieingenjor\w*",
    # Not bare "faculty": titles say "PhD position, Faculty of Science".
    "faculty": r"lecturer|professor\w*|professur|tenure[- ]track|chair in|reader in|"
    r"faculty position|faculty member|teaching (associate|fellow)|"
    r"established researcher|leading researcher|\(r3\)|\(r4\)|docent|maitre de conferences|"
    r"universitair docent|hoogleraar|\w*lektor\w*",  # Swedish (universitets)lektor
    "scholarship": r"scholarship\w*|bursary|bursaries|stipendium|stipendien|beca|borsa di studio|"
    r"bolsa|grant for students",
}
_LEVEL_RE = {lvl: re.compile(rf"(?<![a-z0-9])(?:{p})(?![a-z0-9])") for lvl, p in _LEVEL_PATTERNS.items()}

# Description text is noisy: "Master's degree required" is in every PhD ad, and admin
# jobs "support researchers and PhD students". So descriptions only count when the
# title and hints say nothing, and only these explicit phrases about the post itself.
_DESCRIPTION_RE = {
    "phd": re.compile(
        r"(?<![a-z0-9])(?:(phd|doctoral) (position|post|studentship|project)s?|"
        r"position as (a )?(phd|doctoral) (student|candidate|researcher)|"
        r"doktorandanstallning|doktorandtjanst)(?![a-z0-9])"
    ),
    "postdoc": re.compile(
        r"(?<![a-z0-9])(?:post-?doc(toral)? (position|post|fellowship)s?|"
        r"postdoktoranstallning|postdoktortjanst)(?![a-z0-9])"
    ),
}

# EURAXESS researcher profiles (the R1–R4 European framework).
_PROFILE_LEVELS = {
    "(r1)": "phd",
    "(r2)": "postdoc",
    "(r3)": "faculty",
    "(r4)": "faculty",
}

# --- funding --------------------------------------------------------------

_UNFUNDED = re.compile(
    r"self[- ]funded|unfunded|no funding (is )?available|without funding|"
    r"must (have|secure|obtain) (their|your) own funding|own funding|"
    r"tuition fees? (apply|payable)"
)
_FUNDED = re.compile(
    r"fully[- ]funded|funded (phd|position|studentship|project|place)|studentship|stipend|"
    r"salary|tax[- ]free|tv-?l|tv[oö]d|e ?13|employment contract|paid position|"
    r"tuition (fee )?waiver|living allowance|scholarship covers|gross (annual|monthly)|"
    r"per annum|marie (sklodowska-)?curie"
)
_PAID_LEVELS = {"postdoc", "ra", "faculty"}  # jobs, so paid unless stated otherwise


@dataclass(frozen=True)
class _Field:
    code: str
    area: str
    patterns: tuple[tuple[str, re.Pattern[str]], ...]


@lru_cache(maxsize=1)
def _taxonomy() -> tuple[list[_Field], list[_Field]]:
    """taxonomy.yaml (English) plus every taxonomy.<lang>.yaml next to it."""
    here = Path(__file__).parent
    data = yaml.safe_load((here / "taxonomy.yaml").read_text(encoding="utf-8"))
    patterns: dict[str, list[tuple[str, re.Pattern[str]]]] = {}
    area_of: dict[str, str] = {}
    for area, spec in data.items():
        patterns[area] = _compile(spec.get("general", []))
        area_of[area] = area
        for code, words in spec["fields"].items():
            patterns[code] = _compile(words)
            area_of[code] = area

    for extra in sorted(here.glob("taxonomy.*.yaml")):
        spec = yaml.safe_load(extra.read_text(encoding="utf-8"))
        for code, words in spec["keywords"].items():
            if code not in patterns:
                raise ValueError(f"{extra.name}: unknown taxonomy code {code!r}")
            patterns[code] += _compile(words, compound=spec.get("compound", False))

    subfields = [_Field(c, area_of[c], tuple(p)) for c, p in patterns.items() if c != area_of[c]]
    generals = [_Field(c, c, tuple(p)) for c, p in patterns.items() if c == area_of[c]]
    return subfields, generals


def _compile(words: list[str], compound: bool = False) -> list[tuple[str, re.Pattern[str]]]:
    out = []
    for w in words:
        word = fold(str(w))
        body = re.escape(word)
        rx = rf"(?<![a-z0-9]){body}(?![a-z0-9])" if not compound else rf"[a-z0-9]*{body}[a-z0-9]*"
        out.append((word, re.compile(rx)))
    return out


def classify(p: Posting) -> Posting:
    title = fold(p.title)
    categories = fold(" | ".join(p.hints.get("categories") or []))
    description = fold(p.description)
    strong = f"{title} | {categories}"

    # Levels an adapter already knows (e.g. "every Erasmus Mundus item is a Master's
    # with scholarships") are kept; detected ones are added.
    detected = _levels(strong, description, p.hints)
    p.level = p.level + [lvl for lvl in detected if lvl not in p.level]
    fields, keywords = _fields(title, categories, description)
    # "all" = open to every field (e.g. a general scholarship); keep it if no field was found.
    p.fields = fields or [f for f in p.fields if f == "all"]
    p.keywords = keywords
    found = _funded(f"{strong} | {description} | {fold(p.hints.get('salary') or '')} | "
                    f"{fold(p.hints.get('funding_programme') or '')}", p.level)
    # An adapter's funded=True stands unless the text says it's self-funded.
    if p.funded is None or found is False:
        p.funded = found
    return p


def _levels(strong: str, description: str, hints: dict) -> list[str]:
    found = [lvl for lvl, rx in _LEVEL_RE.items() if rx.search(strong)]
    if found:
        return found
    profiles = fold(" ".join(hints.get("researcher_profiles") or []))
    from_profiles = sorted({lvl for tag, lvl in _PROFILE_LEVELS.items() if tag in profiles})
    if from_profiles:
        return from_profiles
    return [lvl for lvl, rx in _DESCRIPTION_RE.items() if rx.search(description)]


def _fields(title: str, categories: str, description: str) -> tuple[list[str], list[str]]:
    """Sub-fields come from the most specific text that names any: the title, else
    the source's categories (often a broad department like "Physics and Astronomy"),
    else the description (needs 2+ distinct keywords, since descriptions are noisy).
    Areas with no sub-field hit fall back to their general code."""
    subfields, generals = _taxonomy()

    def scan(fields: list[_Field], text: str, min_hits: int) -> dict[str, tuple[_Field, list[str]]]:
        found = {}
        for f in fields:
            words = [w for w, rx in f.patterns if rx.search(text)]
            if len(set(words)) >= min_hits:
                found[f.code] = (f, words)
        return found

    sources = ((title, 1), (categories, 1), (description, 2))
    chosen: dict[str, tuple[_Field, list[str]]] = {}
    for text, min_hits in sources:
        chosen = scan(subfields, text, min_hits)
        if chosen:
            break

    areas_hit = {f.area for f, _ in chosen.values()}
    for text, min_hits in sources:
        for code, (f, words) in scan(generals, text, min_hits).items():
            if f.area not in areas_hit and code not in chosen:
                chosen[code] = (f, words)

    keywords = sorted({w for _, words in chosen.values() for w in words})
    return list(chosen), keywords


def _funded(text: str, levels: list[str]) -> bool | None:
    if _UNFUNDED.search(text):
        return False
    if _FUNDED.search(text):
        return True
    if levels and set(levels) <= _PAID_LEVELS:
        return True
    return None
