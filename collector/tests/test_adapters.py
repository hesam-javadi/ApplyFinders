from datetime import date, datetime

from conftest import FakeFetcher

from applyfinders.adapters import SourceConfig
from applyfinders.adapters.euraxess import BASE as EUR, EuraxessAdapter, parse_listing as eur_parse
from applyfinders.adapters.jobsacuk import BASE as JAC, JobsAcUkAdapter, infer_year
from applyfinders.adapters.jobsacuk import parse_listing as jac_parse
from applyfinders.adapters.rss import RssAdapter

TODAY = date(2026, 12, 15)


# --- EURAXESS ---------------------------------------------------------------

def test_euraxess_parses_job_cards_and_skips_hosting_offers(fixture_text):
    items = list(eur_parse(fixture_text("euraxess_search.html"), "euraxess"))
    assert len(items) == 9
    assert all(p.url.startswith(f"{EUR}/jobs/") and "hosting" not in p.url for p in items)

    first = items[0]
    assert first.external_id == "487648"
    assert first.title == "26-198_R_AR PostDoctoral Researcher in Zebrafish Heart Regeneration"
    assert first.institution == "Institut d'Investigacio Biomedica de Bellvitge (IDIBELL)"
    assert first.country == "Spain"
    assert first.deadline == date(2027, 1, 31)
    assert first.posted_at == datetime(2026, 12, 15)
    assert first.hints["categories"] == ["Biological sciences", "Biology"]
    assert first.hints["researcher_profiles"] == ["Recognised Researcher (R2)"]
    assert first.description.startswith("PostDoctoral Researcher in Zebrafish")


def test_euraxess_stops_paging_when_page_is_all_known(fixture_text):
    page0, page1 = f"{EUR}/jobs/search", f"{EUR}/jobs/search?page=1"
    fetcher = FakeFetcher({page0: fixture_text("euraxess_search.html"), page1: "<html></html>"})
    adapter = EuraxessAdapter(SourceConfig("euraxess", "euraxess", {"max_pages": 5}), fetcher)

    seen: set[str] = set()
    first_run = [p.external_id for p in adapter.fetch(lambda i: i in seen)]
    assert len(first_run) == 9
    assert fetcher.requested == [page0, page1]  # empty page 1 ends paging

    seen.update(first_run)
    fetcher.requested.clear()
    assert list(adapter.fetch(lambda i: i in seen)) == []
    assert fetcher.requested == [page0]  # nothing new on page 0, so no page 1


# --- jobs.ac.uk -------------------------------------------------------------

def test_jobsacuk_parses_cards(fixture_text):
    items = list(jac_parse(fixture_text("jobsacuk_search.html"), "jobsacuk", TODAY))
    assert len(items) == 25
    phd = next(p for p in items if p.external_id == "1097338")
    assert phd.url.startswith(f"{JAC}/job/")
    assert phd.title.startswith("PhD Studentship: Quantum Benchmark")
    assert phd.institution == "University of Exeter"
    assert phd.city == "Exeter"
    assert phd.deadline == date(2026, 12, 22)
    assert phd.posted_at == datetime(2026, 12, 15)
    assert phd.hints["categories"] == ["Physics and Astronomy"]
    assert "stipend" in phd.hints["salary"]


def test_jobsacuk_requests_newest_first_pages(fixture_text):
    page = fixture_text("jobsacuk_search.html")
    url0 = f"{JAC}/search/?sortOrder=1&pageSize=25&startIndex=1"
    url1 = f"{JAC}/search/?sortOrder=1&pageSize=25&startIndex=26"
    fetcher = FakeFetcher({url0: page, url1: "<html></html>"})
    adapter = JobsAcUkAdapter(SourceConfig("jobsacuk", "jobsacuk", {"max_pages": 3}), fetcher)
    assert len(list(adapter.fetch(lambda i: False))) == 25
    assert fetcher.requested == [url0, url1]  # empty page 2 ends paging


def test_infer_year():
    assert infer_year("15 Dec", TODAY, future=False) == date(2026, 12, 15)
    assert infer_year("20 Dec", TODAY, future=False) == date(2025, 12, 20)
    assert infer_year("04 Jan", TODAY, future=True) == date(2027, 1, 4)
    assert infer_year("22 Dec", TODAY, future=True) == date(2026, 12, 22)
    assert infer_year("29 Feb", date(2027, 6, 1), future=True) == date(2028, 2, 29)
    assert infer_year("nonsense", TODAY, future=True) is None


# --- RSS --------------------------------------------------------------------

def test_rss_adapter(fixture_text):
    url = "https://example.edu/feed.xml"
    fetcher = FakeFetcher({url: fixture_text("feed.xml")})
    adapter = RssAdapter(SourceConfig("ex", "rss", {"url": url}), fetcher)
    items = list(adapter.fetch(lambda i: False))
    assert [p.title for p in items] == [
        "Doctoral Researcher in Machine Learning for Climate Models",
        "Postdoc in Organic Synthesis",
    ]
    first = items[0]
    assert first.url == "https://example.edu/vacancies/101"
    assert first.description == "A fully funded 4-year position. Apply by 31 January."
    assert first.posted_at == datetime(2026, 12, 14, 9, 0, tzinfo=first.posted_at.tzinfo)
    assert first.hints["categories"] == ["Computer Science"]

    known_id = first.external_id
    again = list(adapter.fetch(lambda i: i == known_id))
    assert [p.title for p in again] == ["Postdoc in Organic Synthesis"]
