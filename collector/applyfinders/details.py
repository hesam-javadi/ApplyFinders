"""Pull the details an applicant needs out of a programme, scholarship or job page.

Pages differ, but most split their content under headings ("Eligibility",
"Scholarship value", "How to apply", "Application deadline"...), as <h2>-<h5>,
<dt>/<dd> pairs, table header cells, or a bold "Label:" at the start of a
paragraph. `extract(html)` finds those sections and files each under one of
DETAIL_KEYS by its heading; the text itself stays in the page's language.

`find_deadline` reads dates ("15 January 2027", "January 15, 2027", "2027-01-15",
"15.01.2027", "15 January" = its next occurrence) and returns the earliest one
still ahead: the next deadline when a page lists several rounds.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from urllib.parse import urljoin, urlsplit

from selectolax.lexbor import LexborHTMLParser as HTMLParser
from selectolax.lexbor import LexborNode

from .text import fold, squash

# The keys the bot knows (keep in sync with bot/src/ingest.ts).
DETAIL_KEYS = (
    "funding", "tuition", "requirements", "language", "eligibility",
    "how_to_apply", "start", "duration", "deadline_note",
)
MAX_SECTION = 900

# Heading -> key. Checked in this order; the first match wins.
_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("deadline_note", re.compile(
        r"deadline|application periods?|application dates?|closing date|last (application|day)|"
        r"important dates|key dates|when to apply|application window|sista ansokningsdag")),
    ("language", re.compile(
        r"language (skills|requirements?|proficiency|certificates?|test)|"
        r"(english|german|french|dutch|swedish) (language )?(skills|requirements?|proficiency)|ielts|toefl")),
    ("tuition", re.compile(
        r"tuition|\bfees?\b|semester contribution|costs? of (living|study|studies)|living costs|cost of attendance")),
    ("funding", re.compile(
        r"scholarship (value|amount|benefits?|covers?|inclusions?|package|details)|stipend|salary|"
        r"\bfunding\b|financial (support|aid|package)|what (does|do|will) .{0,30}(cover|include)|"
        r"\bbenefits\b|grant (amount|value)|award value|value of the|we offer|terms of employment|remuneration|"
        r"financing|financial information|scholarships?$")),
    ("eligibility", re.compile(
        r"target group|who (can|may|is eligible to) apply|eligible (countries|nationalities|applicants)|"
        r"nationalit|country eligibility")),
    ("requirements", re.compile(
        r"requirements?|eligib|admission|entry|qualifications?|prerequisit|criteria|"
        r"who should apply|your profile|we are looking for|we expect|applicant profile|selection")),
    ("how_to_apply", re.compile(
        r"how to apply|\bapply\b|application (procedure|process|instructions|documents|guidelines|steps)?$|"
        r"application (procedure|process|instructions|documents|guidelines|steps)|submit|documents|"
        r"application via|applying")),
    ("start", re.compile(r"beginning|\bstart|intake|commencement|course starts|programme starts")),
    ("duration", re.compile(r"duration|length of (study|the programme)|programme length")),
]

_MONTHS = {
    m: i + 1
    for i, names in enumerate([
        ("jan", "january", "januar", "janvier", "januari"),
        ("feb", "february", "februar", "fevrier", "februari"),
        ("mar", "march", "marz", "maerz", "mars", "maart"),
        ("apr", "april", "avril"),
        ("may", "mai", "maj", "mei"),
        ("jun", "june", "juni", "juin"),
        ("jul", "july", "juli", "juillet"),
        ("aug", "august", "aout", "augusti", "augustus"),
        ("sep", "sept", "september", "septembre"),
        ("oct", "october", "oktober", "octobre"),
        ("nov", "november", "novembre"),
        ("dec", "december", "dezember", "decembre"),
    ])
    for m in names
}
_MONTH = r"(" + "|".join(sorted(_MONTHS, key=len, reverse=True)) + r")\.?"
_DAY = r"(\d{1,2})(?:st|nd|rd|th)?"
_YEAR = r"(20\d\d)"
_DATE_PATTERNS: list[tuple[re.Pattern[str], tuple[str, str, str]]] = [
    (re.compile(r"\b" + _YEAR + r"-(\d{1,2})-(\d{1,2})\b"), ("y", "m", "d")),
    (re.compile(r"\b" + _DAY + r"\s*(?:of\s+)?" + _MONTH + r",?\s+" + _YEAR + r"\b"), ("d", "M", "y")),
    (re.compile(r"\b" + _MONTH + r",?\s+" + _DAY + r",?\s+" + _YEAR + r"\b"), ("M", "d", "y")),
    (re.compile(r"\b(\d{1,2})[./](\d{1,2})[./]" + _YEAR + r"\b"), ("d", "m", "y")),
    # No year: the next time that day comes round.
    (re.compile(r"\b" + _DAY + r"\s*(?:of\s+)?" + _MONTH + r"(?![\s,]*\d)"), ("d", "M", "")),
    (re.compile(r"\b" + _MONTH + r"\s+" + _DAY + r"\b(?![\s,]*\d{4})"), ("M", "d", "")),
]
_DEADLINE_WORDS = re.compile(
    r"deadline|apply by|applications? (close|closes|must be|should be|are accepted|period|window|due)|"
    r"closing date|no later than|last (application )?date|submit(ted)? (your application )?(by|before)|"
    r"until|before|\bclose[sd]? (on|by)|sista ansokningsdag|bewerbungsschluss|date limite"
)
_LINK_WORDS = re.compile(
    r"how[- ]to[- ]apply|admission|application|\bapply\b|scholarship|eligib|requirements|tuition|fees|funding"
)


@dataclass
class Section:
    heading: str
    text: str


def sections(html: str) -> list[Section]:
    """Headed sections of a page, in document order."""
    tree = HTMLParser(html)
    for junk in tree.css("script, style, noscript, nav, footer, header, form, svg"):
        junk.decompose()
    root = tree.body or tree.root
    if root is None:
        return []

    out: list[Section] = []
    current: Section | None = None
    for node in _blocks(root):
        heading, rest = _as_heading(node)
        if heading:
            current = Section(heading, rest)
            out.append(current)
        elif current is not None:
            text = _text(node)
            if text:
                current.text = f"{current.text}\n{text}" if current.text else text
    return [s for s in out if s.text]


def extract(html: str) -> dict[str, str]:
    """{detail key: text} from a page's headed sections (first section wins per key)."""
    found: dict[str, str] = {}
    for s in sections(html):
        key = classify_heading(s.heading)
        if key not in (None, "deadline_note", "duration", "start", "language", "tuition") and len(s.text) < 25:
            continue  # a label or a menu entry, not a section
        if key and key not in found:
            found[key] = s.text
        elif key in ("tuition", "language") and key in found and len(found[key]) < MAX_SECTION:
            # e.g. DAAD: "Tuition fees", "Semester contribution", "Costs of living"
            found[key] += f"\n{s.heading}: {s.text}"
    return {k: cut(v) for k, v in found.items()}


def classify_heading(heading: str) -> str | None:
    h = fold(heading).strip(" :")
    if not h or len(h) > 90:
        return None
    for key, rule in _RULES:
        if rule.search(h):
            return key
    return None


def merge(*parts: dict[str, str]) -> dict[str, str]:
    """First non-empty value per key wins."""
    out: dict[str, str] = {}
    for p in parts:
        for k, v in p.items():
            if k in DETAIL_KEYS and v and k not in out:
                out[k] = cut(v)
    return out


def cut(text: str, limit: int = MAX_SECTION) -> str:
    text = "\n".join(squash(line) for line in text.splitlines() if squash(line))
    if len(text) <= limit:
        return text
    return text[: limit - 1].rsplit(" ", 1)[0] + "…"


# --- deadlines ---------------------------------------------------------------


def find_dates(text: str, today: date) -> list[date]:
    """Every date in the text; dates without a year become their next occurrence."""
    return [d for d, _ in _dates_at(fold(text), today)]


_OPENING = re.compile(r"(open|opens|opening|from|start|starts|starting|begin|begins|available)\W{0,3}(on\W{0,3})?$")


_RANGE_START = re.compile(
    r"^\s*(at\s+\d{1,2}[:.]\d\d\s*(am|pm)?\s*)?(\([^)]{0,25}\)\s*)?(-|–|—|～|~|to\b|till\b|until\b|bis\b)"
)
# "November 3 at 10:00 ～ November 17 at 17:00, 2026": a yearless date takes the
# year written shortly after it.
_YEAR_AFTER = re.compile(r"^[^.;\n]{0,45}?\b(20\d\d)\b")


def _dates_at(t: str, today: date) -> list[tuple[date, int]]:
    """(date, position) for every date; the first date of a range ("1 November -
    15 December") is left out, it is when applications open."""
    out: list[tuple[date, int]] = []
    taken: list[tuple[int, int]] = []
    for pattern, order in _DATE_PATTERNS:
        for m in pattern.finditer(t):
            if any(a < m.end() and m.start() < b for a, b in taken):
                continue  # part of a date already read (e.g. "15 January" in "15 January 2027")
            parts = dict(zip(order, m.groups()))
            if not parts.get("y") and (y := _YEAR_AFTER.match(t[m.end(): m.end() + 60])):
                parts["y"] = y.group(1)
            d = _to_date(parts, today)
            if d:
                taken.append(m.span())
                if not _RANGE_START.match(t[m.end(): m.end() + 40]):
                    out.append((d, m.start()))
    return out


def find_deadline(text: str, today: date, near_words: bool = True, horizon_days: int = 550) -> date | None:
    """Earliest date still ahead. With near_words, only dates within ~120 characters
    after a deadline phrase ("deadline", "apply by", "until"...) count."""
    t = fold(text)
    windows = [t[m.start(): m.end() + 120] for m in _DEADLINE_WORDS.finditer(t)] if near_words else [t]
    # "applications open on 25 January and close on 4 April": skip opening dates
    candidates = [d for w in windows for d, at in _dates_at(w, today) if not _OPENING.search(w[max(0, at - 25):at])]
    ahead = [d for d in candidates if 0 <= (d - today).days <= horizon_days]
    return min(ahead) if ahead else None


def deadline_from(details: dict[str, str], page_text: str, today: date) -> date | None:
    """The deadline section's dates first, then deadline phrases anywhere on the page."""
    if note := details.get("deadline_note"):
        if d := find_deadline(note, today, near_words=False):
            return d
    return find_deadline(page_text, today)


def page_text(html: str) -> str:
    tree = HTMLParser(html)
    for junk in tree.css("script, style, noscript"):
        junk.decompose()
    root = tree.body or tree.root
    return squash(root.text(separator=" ")) if root is not None else ""


def related_links(html: str, base_url: str, limit: int = 2) -> list[str]:
    """Same-site links that look like admission / application / scholarship pages."""
    host = urlsplit(base_url).netloc.removeprefix("www.")
    seen: set[str] = {base_url.rstrip("/")}
    scored: list[tuple[int, str]] = []
    for a in HTMLParser(html).css("a[href]"):
        href = (a.attributes.get("href") or "").strip()
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        url = urljoin(base_url, href).split("#")[0]
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or parts.netloc.removeprefix("www.") != host:
            continue
        if url.lower().endswith((".pdf", ".doc", ".docx", ".jpg", ".png", ".zip")):
            continue
        label = fold(f"{a.text()} {parts.path}")
        hits = len(_LINK_WORDS.findall(label))
        if hits and url.rstrip("/") not in seen:
            seen.add(url.rstrip("/"))
            scored.append((hits, url))
    scored.sort(key=lambda x: -x[0])
    return [u for _, u in scored[:limit]]


# --- helpers -----------------------------------------------------------------

_BLOCK_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "dt", "dd", "th", "td", "blockquote", "pre"}
_HEADING_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6", "dt", "th"}


_BLOCK_SEL = ",".join(sorted(_BLOCK_TAGS))
_CONTAINER_SEL = _BLOCK_SEL + ",div,section,article"


def _blocks(root: LexborNode):
    """Block elements without block descendants, in document order. A <div> with
    text but no block or div inside (common in page builders) counts as a block."""
    for node in root.traverse(include_text=False):
        tag = node.tag
        if tag in _BLOCK_TAGS:
            if not _has_descendant(node, _BLOCK_SEL):
                yield node
        elif tag in ("div", "section", "article"):
            if not _has_descendant(node, _CONTAINER_SEL) and not _inside_block(node):
                yield node


def _has_descendant(node: LexborNode, selector: str) -> bool:
    return any(n.mem_id != node.mem_id for n in node.css(selector))


def _inside_block(node: LexborNode) -> bool:
    p = node.parent
    while p is not None:
        if p.tag in _BLOCK_TAGS:
            return True
        p = p.parent
    return False


def _text(node: LexborNode) -> str:
    text = squash(node.text(separator=" "))
    return f"• {text}" if node.tag == "li" and text else text


def _as_heading(node: LexborNode) -> tuple[str | None, str]:
    """(heading, text after it) when the block is a heading or starts with a bold label."""
    text = squash(node.text(separator=" "))
    if not text:
        return None, ""
    if node.tag in _HEADING_TAGS:
        return (text, "") if len(text) <= 120 else (None, "")
    bold = node.css_first("strong, b")
    if bold is None and node.tag in ("strong", "b"):
        bold = node
    if bold is not None:
        label = squash(bold.text(separator=" "))
        if label and text.startswith(label) and len(label) <= 80:
            rest = text[len(label):].strip(" :–-")
            if not rest and label.rstrip().endswith(":") or not rest and classify_heading(label):
                return label.rstrip(" :"), ""
            if rest and label.rstrip().endswith(":"):
                return label.rstrip(" :"), rest
    # "Deadline: 1 December 2026" written as plain text
    if m := re.match(r"^([A-Za-z][\w /()&'-]{2,40}):\s+(.+)$", text):
        if classify_heading(m.group(1)):
            return m.group(1), m.group(2)
    return None, ""


def _to_date(parts: dict[str, str], today: date) -> date | None:
    try:
        day = int(parts["d"])
        month = int(parts["m"]) if "m" in parts else _MONTHS[parts["M"].rstrip(".")]
        if parts.get("y"):
            return date(int(parts["y"]), month, day)
        d = date(today.year, month, day)
        return d if d >= today else date(today.year + 1, month, day)
    except (KeyError, ValueError):
        return None


_EMPTY = {"no", "none", "n/a", "na", "-", "--", "not applicable", "nein", "keine", "/"}


def useful(details: dict[str, str]) -> dict[str, str]:
    """Drops values that say nothing ("No", "None", "-")."""
    return {k: v for k, v in details.items() if fold(v).strip(" .") not in _EMPTY}


def read_site(fetcher, url: str, today: date, follow: int = 2) -> tuple[dict[str, str], date | None]:
    """Details and next deadline from a programme's page plus up to `follow`
    same-site pages that look like admission/application/scholarship pages.
    Pages that fail to load (robots.txt, 403, timeouts) are skipped."""
    found: list[dict[str, str]] = []
    texts: list[str] = []
    try:
        html = _get(fetcher, url)
    except Exception:
        return {}, None
    pages = [html]
    for link in related_links(html, url, limit=follow):
        try:
            pages.append(_get(fetcher, link))
        except Exception:
            continue
    for page in pages:
        found.append(useful(extract(page)))
        texts.append(page_text(page))
    details = merge(*found)
    deadline = None
    for d, t in zip(found, texts):
        deadline = deadline_from(d, t, today)
        if deadline:
            break
    return details, deadline


def _get(fetcher, url: str) -> str:
    """Quick fetch when the fetcher supports it (the real one does; test fakes may not)."""
    try:
        return fetcher.get_text(url, quick=True)
    except TypeError:
        return fetcher.get_text(url)
