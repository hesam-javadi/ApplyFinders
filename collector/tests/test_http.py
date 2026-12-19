import httpx
import pytest

from applyfinders.http import BlockedByRobots, Fetcher, SiteUnavailable


def fetcher_with(handler) -> Fetcher:
    f = Fetcher(delay_seconds=0, retries=0)
    f._client = httpx.Client(transport=httpx.MockTransport(handler))
    return f


def test_robots_503_reports_site_unavailable():
    # DAAD since 2026-12-18: every page, robots.txt included, is a 503 maintenance page.
    f = fetcher_with(lambda req: httpx.Response(503, text="Maintenance"))
    with pytest.raises(SiteUnavailable, match="HTTP 503"):
        f.get_text("https://site.example/api/search.json?x=1")


def test_robots_disallow_still_blocked():
    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nDisallow: /api/\n")
        return httpx.Response(200, text="ok")

    f = fetcher_with(handler)
    with pytest.raises(BlockedByRobots):
        f.get_text("https://site.example/api/search.json")
    assert f.get_text("https://site.example/page") == "ok"


def test_missing_robots_allows_everything():
    def handler(req):
        if req.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, text="ok")

    assert fetcher_with(handler).get_text("https://site.example/anything") == "ok"
