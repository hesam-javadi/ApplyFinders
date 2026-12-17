from datetime import date

import feedparser
import pytest

from applyfinders import details
from applyfinders.adapters import scholars4dev
from applyfinders.adapters.base import ADAPTERS, SourceConfig
from applyfinders.adapters.curated import CuratedAdapter, external_id as curated_id
from applyfinders.adapters.daad import BASE, SEARCH, DaadAdapter, external_id as daad_id
from applyfinders.adapters.scholars4dev import FEED, Scholars4DevAdapter, parse_entry
from applyfinders.run import collect
from applyfinders.store import SeenStore

from conftest import FakeFetcher

TODAY = date(2026, 12, 17)


# --- find_dates / find_deadline -----------------------------------------------


@pytest.mark.parametrize("text, expected", [
    ("15 January 2027", date(2027, 1, 15)),
    ("January 15, 2027", date(2027, 1, 15)),
    ("April, 4th, 2027", date(2027, 4, 4)),
    ("2027-01-15", date(2027, 1, 15)),
    ("15.01.2027", date(2027, 1, 15)),
    ("15th of January 2027", date(2027, 1, 15)),
    ("15 January", date(2027, 1, 15)),
    ("1 December", date(2027, 12, 1)),
])
def test_find_dates_formats(text, expected):
    assert details.find_dates(text, TODAY) == [expected]


def test_earliest_future_date_wins():
    text = "Round 2: 1 June 2027. Round 1: 1 March 2027."
    assert details.find_deadline(text, TODAY, near_words=False) == date(2027, 3, 1)


def test_past_dates_ignored():
    text = "Earlier round 1 March 2026, next round 1 May 2027."
    assert details.find_deadline(text, TODAY, near_words=False) == date(2027, 5, 1)
    assert details.find_deadline("Closed 1 March 2026", TODAY, near_words=False) is None


def test_dates_beyond_horizon_ignored():
    assert details.find_deadline("1 March 2030", TODAY, near_words=False) is None
    assert details.find_deadline("1 March 2030", TODAY, near_words=False, horizon_days=2000) == date(2030, 3, 1)


def test_near_words_requires_deadline_phrase():
    assert details.find_deadline("The deadline is 1 March 2027", TODAY) == date(2027, 3, 1)
    assert details.find_deadline("Results on 1 May 2027", TODAY) is None
    assert details.find_deadline("Results on 1 May 2027", TODAY, near_words=False) == date(2027, 5, 1)


def test_opening_dates_skipped():
    text = "Applications open on January 25th, 2027 and will close on April, 4th, 2027."
    assert details.find_deadline(text, TODAY) == date(2027, 4, 4)


def test_range_start_skipped():
    assert details.find_deadline("1 November - 15 December", TODAY, near_words=False) == date(2027, 12, 15)


def test_deadline_from_prefers_note():
    d = {"deadline_note": "1 March 2027"}
    assert details.deadline_from(d, "The deadline is 1 June 2027", TODAY) == date(2027, 3, 1)
    assert details.deadline_from({}, "The deadline is 1 June 2027", TODAY) == date(2027, 6, 1)


# --- sections / extract -------------------------------------------------------

LONG = "This text is long enough to count as a real section of the page. "


def test_classify_heading():
    assert details.classify_heading("Application deadline:") == "deadline_note"
    assert details.classify_heading("Tuition fees") == "tuition"
    assert details.classify_heading("Language requirements") == "language"
    assert details.classify_heading("Scholarship value") == "funding"
    assert details.classify_heading("Who can apply?") == "eligibility"
    assert details.classify_heading("Admission requirements") == "requirements"
    assert details.classify_heading("Eligibility") == "requirements"
    assert details.classify_heading("How to apply") == "how_to_apply"
    assert details.classify_heading("Programme starts") == "start"
    assert details.classify_heading("Duration") == "duration"
    assert details.classify_heading("About us") is None
    assert details.classify_heading("x" * 100) is None


def test_extract_headings_h2_h3():
    html = f"""<body><h2>Scholarship value</h2><p>{LONG}Funding.</p>
    <h3>How to apply</h3><p>{LONG}Apply online.</p></body>"""
    out = details.extract(html)
    assert out["funding"].endswith("Funding.")
    assert out["how_to_apply"].endswith("Apply online.")


def test_extract_dt_dd():
    html = "<body><dl><dt>Duration</dt><dd>4 semesters</dd><dt>Programme starts</dt><dd>October</dd></dl></body>"
    assert details.extract(html) == {"duration": "4 semesters", "start": "October"}


def test_extract_bold_label_followed_by_paragraphs():
    html = f"""<body><p><strong>Target group:</strong></p><p>{LONG}Citizens of X.</p>
    <p>{LONG}Second paragraph.</p></body>"""
    out = details.extract(html)
    assert "Citizens of X." in out["eligibility"]
    assert "Second paragraph." in out["eligibility"]


def test_extract_inline_bold_label():
    out = details.extract("<body><p><strong>Deadline:</strong> 1 Feb 2027</p></body>")
    assert out == {"deadline_note": "1 Feb 2027"}


def test_extract_plain_text_label():
    out = details.extract("<body><p>Deadline: 1 Feb 2027</p></body>")
    assert out == {"deadline_note": "1 Feb 2027"}


def test_first_section_wins_except_tuition_and_language():
    html = f"""<body>
    <h2>Funding</h2><p>{LONG}first funding</p>
    <h2>Financial support</h2><p>{LONG}second funding</p>
    <h2>Tuition fees</h2><p>No fees</p>
    <h2>Semester contribution</h2><p>EUR 300 each term</p>
    <h2>Language requirements</h2><p>English B2</p>
    <h2>IELTS</h2><p>Score 6.5</p>
    </body>"""
    out = details.extract(html)
    assert "first funding" in out["funding"] and "second funding" not in out["funding"]
    assert "No fees" in out["tuition"] and "EUR 300 each term" in out["tuition"]
    assert "English B2" in out["language"] and "Score 6.5" in out["language"]


def test_extract_ignores_script_style_nav():
    html = f"""<body><nav><h2>Tuition fees</h2><p>nav text</p></nav>
    <script>var x = "Deadline: 1 Feb 2027";</script><style>.a{{}}</style>
    <h2>Duration</h2><p>2 years</p></body>"""
    assert details.extract(html) == {"duration": "2 years"}


def test_extract_cuts_long_sections():
    html = f"<body><h2>Funding</h2><p>{'word ' * 400}</p></body>"
    value = details.extract(html)["funding"]
    assert len(value) <= details.MAX_SECTION
    assert value.endswith("…")


def test_useful_drops_empty_values():
    d = {"funding": "No", "tuition": "None", "language": "-", "start": "October", "duration": "N/A."}
    assert details.useful(d) == {"start": "October"}


# --- related_links / read_site --------------------------------------------------

BASE_URL = "https://uni.example/programme"
LINKS = """<body>
<a href="/admission">Admission</a>
<a href="https://www.uni.example/scholarships/apply">Scholarship and apply</a>
<a href="/news/other">News</a>
<a href="mailto:apply@uni.example">Apply by mail</a>
<a href="/apply/form.pdf">Apply form</a>
<a href="https://other.example/apply">Apply elsewhere</a>
<a href="#apply">Apply here</a>
<a href="/programme">Programme apply</a>
</body>"""


def test_related_links_same_site_only():
    links = details.related_links(LINKS, BASE_URL, limit=10)
    assert links == ["https://www.uni.example/scholarships/apply", "https://uni.example/admission"]


def test_related_links_limit():
    assert len(details.related_links(LINKS, BASE_URL, limit=1)) == 1
    assert details.related_links(LINKS, BASE_URL, limit=0) == []


def test_read_site_takes_deadline_from_second_page():
    first = f'<body><a href="/admission">Admission</a><h2>Duration</h2><p>2 years</p></body>'
    second = "<body><h2>Application deadline</h2><p>1 March 2027</p></body>"
    fake = FakeFetcher({BASE_URL: first, "https://uni.example/admission": second})
    found, deadline = details.read_site(fake, BASE_URL, TODAY)
    assert deadline == date(2027, 3, 1)
    assert found["duration"] == "2 years"
    assert found["deadline_note"] == "1 March 2027"
    assert fake.requested == [BASE_URL, "https://uni.example/admission"]


def test_read_site_follow_zero_and_failed_related_page():
    first = '<body><a href="/admission">Admission</a><h2>Duration</h2><p>2 years</p></body>'
    fake = FakeFetcher({BASE_URL: first})
    found, deadline = details.read_site(fake, BASE_URL, TODAY)  # related page raises, is skipped
    assert found == {"duration": "2 years"} and deadline is None
    fake = FakeFetcher({BASE_URL: first})
    details.read_site(fake, BASE_URL, TODAY, follow=0)
    assert fake.requested == [BASE_URL]


def test_read_site_first_page_fails():
    assert details.read_site(FakeFetcher({}), BASE_URL, TODAY) == ({}, None)


# --- scholars4dev ---------------------------------------------------------------


@pytest.fixture
def s4d_entries(fixture_text):
    return {e.title: e for e in feedparser.parse(fixture_text("scholars4dev_feed.xml")).entries}


def test_s4d_closed_item_dropped(s4d_entries):
    p = parse_entry(s4d_entries["Africa Scholarship Programme at Wageningen University"], "s4d", set(), TODAY)
    assert p.hints["drop"] is True


def test_s4d_list_and_roundup_dropped(s4d_entries):
    for title, e in s4d_entries.items():
        if title.startswith(("Top 10+", "New Scholarships")):
            assert parse_entry(e, "s4d", set(), TODAY).hints["drop"] is True, title


def test_s4d_open_item_kept(s4d_entries):
    p = parse_entry(s4d_entries["Bocconi University PhD Fellowships for International Students"], "s4d", set(), TODAY)
    assert p.hints["drop"] is False
    assert p.level == ["phd", "scholarship"]
    assert p.countries == ["IT"]
    assert p.deadline == date(2027, 1, 18)
    assert p.institution == "Bocconi University"
    assert p.funded is True
    assert {"funding", "eligibility", "how_to_apply"} <= set(p.details)


def test_s4d_eligible_groups_filter(s4d_entries):
    base = s4d_entries["Bocconi University PhD Fellowships for International Students"]
    entry = feedparser.FeedParserDict(base)
    entry["tags"] = [{"term": "Masters"}, {"term": "Africans"}, {"term": "Netherlands"}]
    assert parse_entry(entry, "s4d", {"asians"}, TODAY).hints["drop"] is True
    assert parse_entry(entry, "s4d", set(), TODAY).hints["drop"] is False
    assert parse_entry(entry, "s4d", {"africans"}, TODAY).hints["drop"] is False


def test_s4d_adapter_fetches_feed(fixture_text, monkeypatch):
    class FixedDate(date):
        @classmethod
        def today(cls):
            return TODAY

    monkeypatch.setattr(scholars4dev, "date", FixedDate)
    fake = FakeFetcher({FEED: fixture_text("scholars4dev_feed.xml")})
    adapter = Scholars4DevAdapter(SourceConfig("s4d", "scholars4dev", {"max_pages": 1}), fake)
    out = list(adapter.fetch(lambda _id: False))
    assert len(out) == 4
    assert [p.title for p in out if not p.hints["drop"]] == [
        "Bocconi University PhD Fellowships for International Students"]
    assert fake.requested == [FEED]


# --- DAAD -----------------------------------------------------------------------


def daad_fake(fixture_text, search=None):
    return FakeFetcher({
        f"{SEARCH}?degree%5B%5D=2&limit=100&offset=0&sort=4": search or fixture_text("daad_search.json"),
        BASE + "/deutschland/studienangebote/international-programmes/en/detail/4722/":
            fixture_text("daad_detail.html"),
    })


def daad(fake, **params):
    return DaadAdapter(SourceConfig("daad", "daad", params), fake, today=TODAY)


def test_daad_no_deadline_course_dropped_without_detail_fetch(fixture_text):
    fake = daad_fake(fixture_text)
    out = {p.external_id.split("-")[0]: p for p in daad(fake).fetch(lambda _id: False)}
    assert out["10396"].hints["drop"] is True
    assert not any("10396" in u for u in fake.requested)


def test_daad_programme_parsed(fixture_text):
    fake = daad_fake(fixture_text)
    out = {p.external_id.split("-")[0]: p for p in daad(fake).fetch(lambda _id: False)}
    p = out["4722"]
    assert p.hints["drop"] is False
    assert p.title == "Master of Science: Actuarial and Financial Mathematics"
    assert p.country == "DE"
    assert p.level == ["masters"]
    assert p.deadline == date(2027, 4, 30)
    for key in ("tuition", "requirements", "language", "deadline_note"):
        assert p.details.get(key), key
    assert p.details["language"].startswith("Teaching language")


def test_daad_max_details_zero(fixture_text):
    fake = daad_fake(fixture_text)
    out = list(daad(fake, max_details=0).fetch(lambda _id: False))
    assert [p.external_id.split("-")[0] for p in out] == ["10396"]
    assert len(fake.requested) == 1


def test_daad_external_id_changes_with_round():
    a = {"id": 4722, "applicationDeadline": "Register by 31 October 2026 + 1 more"}
    b = {"id": 4722, "applicationDeadline": "Register by 30 April 2027"}
    assert daad_id(a) != daad_id(b)
    assert daad_id(a) == daad_id(dict(a))
    assert daad_id(a).startswith("4722-")


def test_daad_known_ids_skipped(fixture_text):
    fake = daad_fake(fixture_text)
    assert list(daad(fake).fetch(lambda _id: True)) == []


# --- curated watch mode ---------------------------------------------------------

PAGE_URL = "https://uni.example/msc"
OTHER_URL = "https://other.example/msc"


def curated(tmp_path, yaml_text, pages):
    f = tmp_path / "curated.yaml"
    f.write_text(yaml_text, encoding="utf-8")
    fake = FakeFetcher(pages)
    return CuratedAdapter(SourceConfig("cur", "curated", {"file": str(f)}), fake), fake


@pytest.fixture
def fixed_today(monkeypatch):
    from applyfinders.adapters import curated as mod

    class FixedDate(date):
        @classmethod
        def today(cls):
            return TODAY

    monkeypatch.setattr(mod, "date", FixedDate)


def test_curated_watched_entry_gets_deadline_and_details(tmp_path, fixed_today):
    page = "<body><h2>Application deadline</h2><p>1 March 2027</p><h2>Duration</h2><p>2 years</p></body>"
    adapter, fake = curated(tmp_path, f"entries:\n  - {{title: MSc, url: {PAGE_URL}, level: [masters]}}\n",
                            {PAGE_URL: page})
    [p] = list(adapter.fetch(lambda _id: False))
    assert p.deadline == date(2027, 3, 1)
    assert p.details["duration"] == "2 years"
    assert p.external_id == curated_id(PAGE_URL, date(2027, 3, 1))
    assert fake.requested == [PAGE_URL]


def test_curated_watched_entry_without_future_deadline_not_yielded(tmp_path, fixed_today):
    page = "<body><h2>Application deadline</h2><p>1 March 2026</p></body>"
    adapter, _ = curated(tmp_path, f"entries:\n  - {{title: MSc, url: {PAGE_URL}, level: [masters]}}\n",
                         {PAGE_URL: page})
    assert list(adapter.fetch(lambda _id: False)) == []


def test_curated_entry_with_deadline_not_fetched(tmp_path, fixed_today):
    adapter, fake = curated(
        tmp_path, f"entries:\n  - {{title: MSc, url: {PAGE_URL}, level: [masters], deadline: 2027-02-01}}\n", {})
    [p] = list(adapter.fetch(lambda _id: False))
    assert p.deadline == date(2027, 2, 1)
    assert fake.requested == []
    assert p.external_id != curated_id(PAGE_URL, date(2027, 3, 1))
    assert p.external_id == curated_id(PAGE_URL, date(2027, 2, 1))


def test_curated_known_entry_not_yielded(tmp_path, fixed_today):
    adapter, _ = curated(
        tmp_path, f"entries:\n  - {{title: MSc, url: {PAGE_URL}, level: [masters], deadline: 2027-02-01}}\n", {})
    assert list(adapter.fetch(lambda _id: True)) == []


# --- run.collect ----------------------------------------------------------------


def _register_drop():
    from collections.abc import Iterator

    from applyfinders.adapters.base import Adapter
    from applyfinders.models import Posting

    class Fake(Adapter):
        def fetch(self, known) -> Iterator[Posting]:
            for name, drop in (("keep", False), ("skip", True)):
                if not known(name):
                    yield Posting(self.source.id, name, f"https://x.example/{name}", f"MSc position {name}",
                                  level=["masters"], hints={"drop": drop})

    ADAPTERS["dropfake"] = Fake


@pytest.fixture
def dropfake():
    _register_drop()
    yield
    ADAPTERS.pop("dropfake", None)


def test_collect_drop_skipped_and_remembered(dropfake):
    store = SeenStore(":memory:")
    sources = [SourceConfig("d", "dropfake")]
    postings, results = collect(sources, FakeFetcher({}), store)
    assert [p.external_id for p in postings] == ["keep"]
    assert (results[0].new, results[0].skipped) == (1, 1)
    postings, results = collect(sources, FakeFetcher({}), store)
    assert postings == []
    assert (results[0].new, results[0].skipped, results[0].duplicates) == (0, 0, 0)


def test_collect_refresh_resends_seen_items(dropfake):
    store = SeenStore(":memory:")
    sources = [SourceConfig("d", "dropfake")]
    collect(sources, FakeFetcher({}), store)
    postings, results = collect(sources, FakeFetcher({}), store, refresh={"d"})
    assert results[0].skipped == 1
    assert results[0].new + results[0].duplicates == 1
    assert results[0].error is None


def test_collect_refresh_rss(fixture_text):
    store = SeenStore(":memory:")
    fake = FakeFetcher({"https://feed.example/rss": fixture_text("feed.xml")})
    sources = [SourceConfig("rss1", "rss", {"url": "https://feed.example/rss"})]
    first, _ = collect(sources, fake, store)
    assert first
    again, _ = collect(sources, fake, store)
    assert again == []
    resent, results = collect(sources, fake, store, refresh={"rss1"})
    assert results[0].error is None
    assert results[0].new + results[0].duplicates == len(first)


def test_opening_date_skipped_inside_a_deadline_section_too():
    from datetime import date as _date

    from applyfinders.details import find_deadline

    note = "Applications for the 2027 intake will open on January 25th, 2027 and will close on April, 4th, 2027."
    assert find_deadline(note, _date(2026, 12, 17), near_words=False) == _date(2027, 4, 4)


def test_yearless_dates_take_the_year_written_after_them():
    from datetime import date as _date

    from applyfinders.details import find_deadline

    today = _date(2026, 12, 17)
    # the whole range is in 2026: passed, not "next September"
    assert find_deadline("September 15–October 20, 2026.", today, near_words=False) is None
    assert find_deadline(
        "November 3 at 10:00 ～November 17 at 17:00, 2026. June Application: June 1 ～ June 8, 2027",
        today, near_words=False) == _date(2027, 6, 8)
    # a year after the end of the sentence does not count
    assert find_deadline("Apply by 15 March. Results in 2027.", today, near_words=False) == _date(2027, 3, 15)


def test_range_start_with_a_time_is_skipped():
    from datetime import date as _date

    from applyfinders.details import find_deadline

    note = "June Application: June 1 at 10:00 ~ June 8 at 17:00, 2027"
    assert find_deadline(note, _date(2026, 12, 17), near_words=False) == _date(2027, 6, 8)
