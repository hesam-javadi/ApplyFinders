"""wp_scholarships (WordPress scholarship blogs), jobs.ac.uk discipline listings,
and general scholarships reaching users who picked fields."""

from datetime import date

import feedparser
from conftest import FakeFetcher

from applyfinders.adapters import SourceConfig
from applyfinders.adapters.jobsacuk import BASE as JAC, JobsAcUkAdapter
from applyfinders.adapters.wp_scholarships import Rules, WpScholarshipsAdapter, parse_entry
from applyfinders.pipeline import process

TODAY = date(2026, 12, 19)
FEED = "https://blog.example/category/scholarships/feed/"
PARAMS = {
    "feed": FEED,
    "max_pages": 2,
    "levels": {"Masters/Postgraduate": "masters", "PhD/Postdoctoral": "phd"},
    "regions": ["Africa", "America", "Asia", "Europe"],
    "eligible_regions": ["Asia"],
    "skip_titles": ["opportunities currently open"],
}


def item(title: str, cats: list[str], body: str, guid: str | None = None) -> str:
    tags = "".join(f"<category><![CDATA[{c}]]></category>" for c in cats)
    return (
        f"<item><title>{title}</title><link>https://blog.example/{abs(hash(title))}/</link>"
        f"<guid>{guid or title}</guid><pubDate>Fri, 18 Dec 2026 10:00:00 +0000</pubDate>{tags}"
        f"<description><![CDATA[{body}]]></description></item>"
    )


def feed(*items: str) -> str:
    return f'<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>{"".join(items)}</channel></rss>'


OPEN_MASTERS = item(
    "Example University Masters Scholarship 2027 (Fully-funded)",
    ["Scholarships", "Asia", "Africa", "Masters/Postgraduate"],
    "Deadline: April 14, 2027 Applications are open for a master's scholarship covering tuition.",
)
AFRICA_ONLY = item(
    "Example PhD Grants for Ghanaian Researchers",
    ["Scholarships", "Africa", "PhD/Postdoctoral"],
    "Deadline: February 1, 2027 For Ghanaian doctoral candidates.",
)
UNDERGRAD = item(
    "Example Undergraduate Scholarship 2027",
    ["Scholarships", "Asia", "Undergraduate"],
    "Deadline: March 1, 2027 For first-year undergraduates.",
)
ROUNDUP = item(
    "10 Scholarship Opportunities Currently Open",
    ["Scholarships", "Asia", "Masters/Postgraduate", "PhD/Postdoctoral"],
    "1. A list of scholarships.",
)
PASSED = item(
    "Example Doctoral Fellowship 2026",
    ["Scholarships", "PhD/Postdoctoral"],
    "Deadline: December 10, 2026 Applications closed last week.",
)
DESIGN_NO_REGION = item(
    "Example School of Design MA Scholarship in Graphic Design",
    ["Scholarships", "Masters/Postgraduate"],
    "Applications close on 31 January 2027.",
)


def entries(*items: str):
    return feedparser.parse(feed(*items)).entries


def parse(raw: str):
    return parse_entry(entries(raw)[0], "blog", Rules.from_params(PARAMS), TODAY)


def test_keeps_masters_open_to_asia():
    p = parse(OPEN_MASTERS)
    assert not p.hints["drop"]
    assert p.level == ["masters", "scholarship"]
    assert p.deadline == date(2027, 4, 14)
    assert p.funded is True
    assert p.fields == ["all"]


def test_drops_other_regions_undergrad_roundups_and_passed():
    for raw in (AFRICA_ONLY, UNDERGRAD, ROUNDUP, PASSED):
        assert parse(raw).hints["drop"], raw[:60]


def test_post_naming_no_region_is_kept_and_field_comes_from_title():
    p = parse(DESIGN_NO_REGION)
    assert not p.hints["drop"]
    assert p.deadline == date(2027, 1, 31)
    p = process(p, SourceConfig("blog", "wp_scholarships", PARAMS))
    assert p.fields == ["hum.graphic"]


def test_general_scholarship_stays_open_to_all_fields():
    p = process(parse(OPEN_MASTERS), SourceConfig("blog", "wp_scholarships", PARAMS))
    assert p.fields == ["all"]


def test_adapter_pages_until_nothing_new():
    page1 = feed(OPEN_MASTERS, AFRICA_ONLY)
    page2 = feed(DESIGN_NO_REGION)
    fetcher = FakeFetcher({FEED: page1, FEED + "?paged=2": page2})
    adapter = WpScholarshipsAdapter(SourceConfig("blog", "wp_scholarships", PARAMS), fetcher)
    titles = [p.title for p in adapter.fetch(lambda i: False)]
    assert len(titles) == 3
    assert fetcher.requested == [FEED, FEED + "?paged=2"]

    fetcher = FakeFetcher({FEED: page1})
    adapter = WpScholarshipsAdapter(SourceConfig("blog", "wp_scholarships", PARAMS), fetcher)
    assert list(adapter.fetch(lambda i: True)) == []
    assert fetcher.requested == [FEED]  # page 1 all known: stop


def test_jobsacuk_path_narrows_the_search(fixture_text):
    page = fixture_text("jobsacuk_search.html")
    path = "/search/creative-arts-and-design/phd"
    url0 = f"{JAC}{path}?sortOrder=1&pageSize=25&startIndex=1"
    fetcher = FakeFetcher({url0: page})
    src = SourceConfig("jobsacuk-arts", "jobsacuk", {"path": path, "max_pages": 1})
    assert len(list(JobsAcUkAdapter(src, fetcher).fetch(lambda i: False))) == 25
    assert fetcher.requested == [url0]


def test_scholars4dev_posts_are_open_to_all_fields_unless_named(fixture_text):
    from applyfinders.adapters.scholars4dev import parse_entry as s4d_parse

    posts = [s4d_parse(e, "s4d", set(), TODAY) for e in feedparser.parse(fixture_text("scholars4dev_feed.xml")).entries]
    posts = [process(p, SourceConfig("s4d", "scholars4dev")) for p in posts if p]
    assert all(p.fields for p in posts)  # never empty: "all" or the fields found
    assert any(p.fields == ["all"] for p in posts)


def test_discipline_listing_fills_fields_when_post_names_none():
    from applyfinders.models import Posting

    src = SourceConfig("jobsacuk-arts", "jobsacuk", defaults={"level": ["phd"], "fields": ["hum.music", "hum.design"]})
    general = process(Posting("jobsacuk-arts", "1", "https://x", "AHRC Doctoral Landscape Awards"), src)
    assert general.fields == ["hum.music", "hum.design"] and general.level == ["phd"]
    area_only = process(Posting("jobsacuk-arts", "2", "https://x", "PhD Studentships in the Humanities"), src)
    assert area_only.fields == ["hum.music", "hum.design"]
    specific = process(Posting("jobsacuk-arts", "3", "https://x", "PhD in Data Visualization and HCI"), src)
    assert specific.fields == ["cs.hci"]
