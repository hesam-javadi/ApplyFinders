import re
from datetime import date

import pytest
from conftest import FakeFetcher

from applyfinders.adapters import SourceConfig
from applyfinders.adapters.curated import load as load_curated
from applyfinders.adapters.sitemap_jobposting import SitemapJobPostingAdapter, job_urls, parse_job_page
from applyfinders.adapters.varbi import VarbiAdapter, english_url, parse_deadline
from applyfinders.jsonld import find_job_postings, summarize
from applyfinders.pipeline import process

NATURE_PATTERN = re.compile(r"/naturecareers/job/(\d+)/")
SITEMAP = "https://www.nature.com/naturecareers/sitemap2-1.xml"


# --- JSON-LD -----------------------------------------------------------------------

def test_jobposting_from_nature_page(fixture_text):
    jobs = find_job_postings(fixture_text("nature_job.html"))
    assert len(jobs) == 1
    s = summarize(jobs[0])
    assert s["title"].startswith("Tenure and Tenure-Track Faculty")
    assert s["institution"] == "Rutgers New Jersey Medical School"
    assert s["countries"] == ["US"]
    assert s["city"] == "Newark"
    assert s["deadline"] == date(2027, 3, 14)
    assert s["posted_at"].date() == date(2026, 12, 14)
    assert len(s["description"]) > 500 and "<" not in s["description"][:200]


def test_jsonld_handles_graph_lists_and_bad_blocks():
    html = (
        '<script type="application/ld+json">{not json</script>'
        '<script type="application/ld+json">{"@graph": [{"@type": "WebPage"},'
        ' {"@type": ["JobPosting"], "title": "PhD in Optics", "validThrough": "2027-01-31",'
        '  "hiringOrganization": "DTU", "jobLocation": {"address": {"addressCountry": {"name": "Denmark"}}}}]}</script>'
    )
    jobs = find_job_postings(html)
    assert len(jobs) == 1
    s = summarize(jobs[0])
    assert (s["title"], s["institution"], s["countries"], s["deadline"]) == (
        "PhD in Optics", "DTU", ["Denmark"], date(2027, 1, 31))


# --- sitemap adapter ------------------------------------------------------------------

def test_sitemap_urls_newest_first(fixture_text):
    urls = job_urls(fixture_text("nature_sitemap.xml"), NATURE_PATTERN)
    assert len(urls) == 12
    ids = [int(i) for i, _ in urls]
    assert ids == sorted(ids, reverse=True)


def test_sitemap_adapter_fetches_only_new_up_to_cap(fixture_text):
    urls = job_urls(fixture_text("nature_sitemap.xml"), NATURE_PATTERN)
    pages = {SITEMAP: fixture_text("nature_sitemap.xml")}
    pages.update({u: fixture_text("nature_job.html") for _, u in urls})
    fetcher = FakeFetcher(pages)
    src = SourceConfig("nature-careers", "sitemap_jobposting",
                       {"sitemap": SITEMAP, "url_pattern": NATURE_PATTERN.pattern, "max_new": 3})
    known = {urls[0][0]}
    items = list(SitemapJobPostingAdapter(src, fetcher).fetch(lambda i: i in known))
    assert [p.external_id for p in items] == [u[0] for u in urls[1:4]]
    assert fetcher.requested == [SITEMAP] + [u for _, u in urls[1:4]]
    p = process(items[0], src)
    assert p.country == "US" and p.deadline == date(2027, 3, 14)
    assert p.level == ["faculty"]


def test_sitemap_adapter_skips_a_failing_job_page(fixture_text):
    urls = job_urls(fixture_text("nature_sitemap.xml"), NATURE_PATTERN)
    pages = {SITEMAP: fixture_text("nature_sitemap.xml")}
    pages.update({u: fixture_text("nature_job.html") for _, u in urls[1:3]})

    class Flaky(FakeFetcher):
        def get_text(self, url):
            if url == urls[0][1]:
                self.requested.append(url)
                raise RuntimeError("502 Bad Gateway")
            return super().get_text(url)

    fetcher = Flaky(pages)
    src = SourceConfig("nature-careers", "sitemap_jobposting",
                       {"sitemap": SITEMAP, "url_pattern": NATURE_PATTERN.pattern, "max_new": 3})
    items = list(SitemapJobPostingAdapter(src, fetcher).fetch(lambda i: False))
    assert [p.external_id for p in items] == [u[0] for u in urls[1:3]]


def test_jobposting_inside_webpage_main_entity():
    html = (
        '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage",'
        '"mainEntity":{"@type":"JobPosting","title":"PhD researcher in Law",'
        '"validThrough":"2027-03-01T23:59:59+01:00",'
        '"hiringOrganization":{"@type":"Organization","name":"University of Amsterdam"},'
        '"jobLocation":{"@type":"Place","address":{"addressCountry":"NL","addressLocality":"Amsterdam"}}}}'
        '</script>'
    )
    p = parse_job_page(html, "https://www.academictransfer.com/en/jobs/1/x/", "1", "academictransfer")
    assert p and p.title == "PhD researcher in Law" and p.countries == ["NL"]
    assert p.deadline == date(2027, 3, 1) and p.institution == "University of Amsterdam"


def test_page_without_jobposting_is_skipped():
    assert parse_job_page("<html></html>", "https://x", "1", "s") is None


# --- Varbi deadlines ------------------------------------------------------------------

def test_varbi_deadline_from_job_page(fixture_text):
    assert parse_deadline(fixture_text("varbi_job.html")) == date(2027, 1, 15)
    assert parse_deadline("<p>no date here</p>") is None
    # Ads written in Swedish, as Varbi shows them even on the /en/ page:
    assert parse_deadline('<dt>Sista ansökningsdag</dt>\n <dd><span>2027-01-11</span></dd>') == date(2027, 1, 11)


@pytest.mark.parametrize("url, expected", [
    ("https://kth.varbi.com/se/what:job/jobID:1/", "https://kth.varbi.com/en/what:job/jobID:1/"),
    ("https://kth.varbi.com/what:job/jobID:1/", "https://kth.varbi.com/en/what:job/jobID:1/"),
    ("https://kth.varbi.com/en/what:job/jobID:1/", "https://kth.varbi.com/en/what:job/jobID:1/"),
])
def test_varbi_english_url(url, expected):
    assert english_url(url) == expected


def test_varbi_adapter_adds_deadlines_within_budget(fixture_text):
    feed = """<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
      <item><title>Doktorand inom maskininlärning</title><link>https://kth.varbi.com/se/what:job/jobID:1/</link></item>
      <item><title>Postdoktor i fysik</title><link>https://kth.varbi.com/se/what:job/jobID:2/</link></item>
    </channel></rss>"""
    fetcher = FakeFetcher({
        "https://kth.varbi.com/what:rssfeed/": feed,
        "https://kth.varbi.com/en/what:job/jobID:1/": fixture_text("varbi_job.html"),
    })
    src = SourceConfig("varbi-kth", "varbi", {"org": "kth", "max_details": 1})
    items = list(VarbiAdapter(src, fetcher).fetch(lambda i: False))
    assert [p.deadline for p in items] == [date(2027, 1, 15), None]  # second over budget


# --- curated --------------------------------------------------------------------------

def test_curated_entries_and_new_round_changes_id():
    text = """
entries:
  - title: Example Excellence Scholarship
    url: https://example.edu/s
    countries: [CH]
    level: [masters, scholarship]
    fields: [all]
    funded: true
    deadline: 2027-12-15
"""
    [p] = load_curated(text, "curated")
    assert (p.country, p.countries, p.deadline, p.fields) == ("CH", ["CH"], date(2027, 12, 15), ["all"])
    [next_round] = load_curated(text.replace("2027-12-15", "2028-12-15"), "curated")
    assert next_round.external_id != p.external_id


def test_curated_requires_core_fields():
    with pytest.raises(ValueError, match="missing url"):
        list(load_curated("entries:\n  - title: X\n    level: [phd]\n", "curated"))


def test_shipped_curated_file_is_valid():
    from applyfinders.adapters.curated import DEFAULT_FILE
    entries = list(load_curated(DEFAULT_FILE.read_text(encoding="utf-8"), "curated"))
    assert len(entries) >= 30
    assert all(p.url.startswith("https://") and p.level and p.countries for p in entries)
    assert len({p.url for p in entries}) == len(entries)  # no duplicates
