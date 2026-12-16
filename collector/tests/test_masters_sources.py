import json

from conftest import FakeFetcher

from applyfinders.adapters import SourceConfig
from applyfinders.adapters.erasmus_mundus import (
    CATALOGUE,
    RSS,
    ErasmusMundusAdapter,
    parse_catalogue,
    parse_rss,
)
from applyfinders.adapters.studyinsweden import URL as SIS_URL
from applyfinders.adapters.studyinsweden import StudyInSwedenAdapter, parse
from applyfinders.institutions import API as ROR_API
from applyfinders.institutions import RorResolver
from applyfinders.models import Posting
from applyfinders.pipeline import process


class FakeResolver:
    COUNTRIES = {"MALMO UNIVERSITET": "SE", "UNIVERSIDAD DE ALMERIA": "ES"}

    def country(self, name):
        return self.COUNTRIES.get(name.upper())


# --- Erasmus Mundus ---------------------------------------------------------------

def test_catalogue_cards(fixture_text):
    progs = parse_catalogue(fixture_text("erasmus_catalogue_p0.html"))
    assert len(progs) == 20
    assert progs[0].title == "European Master's in Sexology"
    assert progs[0].url == "https://www.emsex.eu/"
    assert progs[0].external_id == "101325621"


def test_rss_details(fixture_text):
    progs = parse_rss(fixture_text("erasmus_rss.xml"))
    assert len(progs) == 30
    first = progs[0]
    assert first.external_id == "101325621"
    assert first.duration == "24 months / 120 ECTS"
    assert "MALMO UNIVERSITET" in first.universities
    assert "Psycology" in first.subjects  # code suffix "(PSY)" removed


def test_adapter_countries_from_rss_else_europe(fixture_text):
    pages = {
        RSS: fixture_text("erasmus_rss.xml"),
        CATALOGUE: fixture_text("erasmus_catalogue_p0.html"),
        f"{CATALOGUE}?page=1": fixture_text("erasmus_catalogue_p9.html"),
        f"{CATALOGUE}?page=2": "<html></html>",
    }
    src = SourceConfig("erasmus-mundus", "erasmus_mundus", {"max_pages": 5})
    adapter = ErasmusMundusAdapter(src, FakeFetcher(pages), resolver=FakeResolver())
    items = [process(p, src) for p in adapter.fetch(lambda i: False)]
    assert len(items) == 40

    emsex = items[0]
    assert emsex.title == "European Master's in Sexology"
    assert emsex.countries == ["ES", "SE"]  # COFAC (PT) unknown to the fake resolver
    assert emsex.country == "ES"
    assert emsex.level[:2] == ["masters", "scholarship"]
    assert emsex.funded is True
    assert "Malmo Universitet" in emsex.description

    not_in_rss = items[-1]  # from the last catalogue page
    assert not_in_rss.countries == ["EU"]
    assert not_in_rss.country is None


def test_adapter_stops_when_page_is_known(fixture_text):
    progs = parse_catalogue(fixture_text("erasmus_catalogue_p0.html"))
    known = {p.external_id for p in progs}
    fetcher = FakeFetcher({RSS: fixture_text("erasmus_rss.xml"), CATALOGUE: fixture_text("erasmus_catalogue_p0.html")})
    src = SourceConfig("erasmus-mundus", "erasmus_mundus", {"max_pages": 5})
    adapter = ErasmusMundusAdapter(src, fetcher, resolver=FakeResolver())
    assert list(adapter.fetch(lambda i: i in known)) == []
    assert fetcher.requested == [RSS, CATALOGUE]


def test_ror_resolver_picks_chosen_or_confident_match():
    def reply(items):
        return json.dumps({"items": items})

    def item(cc, score, chosen=False):
        return {"chosen": chosen, "score": score,
                "organization": {"locations": [{"geonames_details": {"country_code": cc}}]}}

    pages = {
        ROR_API + "MALMO%20UNIVERSITET": reply([item("SE", 1.0, chosen=True)]),
        ROR_API + "SOMEWHERE": reply([item("GR", 0.95)]),
        ROR_API + "VAGUE": reply([item("US", 0.6)]),
    }
    fetcher = FakeFetcher(pages)
    r = RorResolver(fetcher)
    assert r.country("Malmo Universitet") == "SE"
    assert r.country("MALMO UNIVERSITET") == "SE"
    assert fetcher.requested.count(ROR_API + "MALMO%20UNIVERSITET") == 1  # cached
    assert r.country("somewhere") == "GR"
    assert r.country("vague") is None
    assert r.country("not in fake") is None  # fetch error -> None, no crash


# --- Study in Sweden ---------------------------------------------------------------

def test_studyinsweden_filters_by_applicant_country(fixture_text):
    page = fixture_text("studyinsweden.html")
    everyone = list(parse(page, "sis", None))
    iran = list(parse(page, "sis", "IR"))
    assert len(everyone) == 60
    assert len(iran) == 32  # 29 "Not in European Union" + 3 unrestricted
    titles = {p.title for p in iran}
    assert "Chalmers University of Technology scholarships" in titles  # open to non-EU
    assert "The Bicentennial Swedish-American Exchange Fund" not in titles  # US only
    # SISGP lists 33 specific nationalities; Iran isn't one of them.
    assert "Swedish Institute Scholarships for Global Professionals (SISGP)" not in titles
    sisgp = next(p for p in everyone if "SISGP" in p.title)
    assert "#:~:" not in sisgp.url


def test_studyinsweden_posting_shape(fixture_text):
    fetcher = FakeFetcher({SIS_URL: fixture_text("studyinsweden.html")})
    src = SourceConfig("sis", "studyinsweden", {"applicant_country": "IR"})
    items = [process(p, src) for p in StudyInSwedenAdapter(src, fetcher).fetch(lambda i: False)]
    p = items[0]
    assert p.country == "SE" and p.countries == ["SE"]
    assert "scholarship" in p.level
    assert p.funded is True
    assert all(i.fields for i in items)  # field found in title, or "all"
    assert any(i.fields == ["all"] for i in items)


# --- pipeline -----------------------------------------------------------------------

def test_countries_normalized_and_main_country_included():
    src = SourceConfig("x", "rss", defaults={"country": "GB"})
    p = process(Posting("x", "1", "https://x", "PhD in Robotics", country="Sweden",
                        countries=["Norway", "SE", "nowhere"]), src)
    assert p.countries == ["SE", "NO"]
    assert p.country == "SE"


def test_adapter_levels_and_funding_survive_classification():
    src = SourceConfig("x", "rss")
    p = process(Posting("x", "1", "https://x", "Joint Master in Marine Biology",
                        level=["masters", "scholarship"], funded=True), src)
    assert p.level[:2] == ["masters", "scholarship"]
    assert p.funded is True
    self_funded = process(Posting("x", "2", "https://x", "Master in Law", level=["masters"],
                                  funded=True, description="This is a self-funded place."), src)
    assert self_funded.funded is False
