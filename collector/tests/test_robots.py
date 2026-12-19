from applyfinders.robots import Robots

UA = "ApplyFindersBot"


def test_euraxess_allows_paging_but_not_filters(fixture_text):
    r = Robots.parse(fixture_text("robots_euraxess.txt"), UA)
    assert r.allowed("/jobs/search")
    assert r.allowed("/jobs/search?page=3")  # Allow (longer) beats Disallow: /*?
    assert r.allowed("/jobs/487648")
    # "Allow: /jobs" is longer than "Disallow: /*?", so by the standard's
    # longest-match rule even filtered job searches are allowed. Elsewhere,
    # query strings are blocked.
    assert r.allowed("/jobs/search?f%5B0%5D=job_country%3A123")
    assert not r.allowed("/about?lang=fr")
    assert not r.allowed("/user/login")


def test_the_unijobs_blocks_rss_with_wildcards(fixture_text):
    r = Robots.parse(fixture_text("robots_the.txt"), UA)
    assert not r.allowed("/unijobs/jobsrss/?countrycode=GB")
    assert not r.allowed("/unijobs/en-us/jobsrss/x")
    assert r.allowed("/unijobs/listings/")


def test_specific_agent_group_wins_over_star():
    text = "User-agent: *\nDisallow: /\n\nUser-agent: ApplyFindersBot\nAllow: /\n"
    assert Robots.parse(text, UA).allowed("/anything")
    assert not Robots.parse(text, "OtherBot").allowed("/anything")


def test_dollar_anchor_and_empty_disallow():
    r = Robots.parse("User-agent: *\nDisallow: /*.pdf$\nDisallow:\n", UA)
    assert not r.allowed("/files/a.pdf")
    assert r.allowed("/files/a.pdf?download=1")
    assert r.allowed("/")


def test_no_rules_allows_everything():
    assert Robots.parse("", UA).allowed("/x")


def test_crawl_delay_of_our_group():
    text = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nCrawl-delay: 10\nDisallow: /account/\n"
    r = Robots.parse(text, "ApplyFindersBot")
    assert r.crawl_delay == 10 and r.allowed("/jobs/1") and not r.allowed("/account/x")


def test_crawl_delay_outside_any_group_is_ignored():
    r = Robots.parse("Crawl-delay: 10\nUser-agent: *\nDisallow:\n", "ApplyFindersBot")
    assert r.crawl_delay == 0 and r.allowed("/x")
