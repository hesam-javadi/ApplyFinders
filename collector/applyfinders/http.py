"""Polite HTTP client: identifies itself, obeys robots.txt, waits between requests."""

from __future__ import annotations

import os
import time
from urllib.parse import urlsplit

import httpx

from .robots import Robots

ROBOTS_TOKEN = "ApplyFindersBot"
# Set APPLYFINDERS_CONTACT_URL (e.g. your repo URL) so site owners can reach you.
_contact = os.environ.get("APPLYFINDERS_CONTACT_URL")
USER_AGENT = f"{ROBOTS_TOKEN}/0.1" + (f" (+{_contact})" if _contact else "")


MAX_CRAWL_DELAY = 15.0


class BlockedByRobots(Exception):
    pass


class SiteUnavailable(Exception):
    """robots.txt could not be read (5xx or no connection), so per RFC 9309 the
    whole site is treated as off-limits for this run. Usually a site outage or
    maintenance window, not a robots.txt rule; the source recovers by itself."""


class Fetcher:
    def __init__(self, delay_seconds: float = 2.0, timeout: float = 30.0, retries: int = 2):
        self.delay = delay_seconds
        self.retries = retries
        self._client = httpx.Client(
            headers={"User-Agent": USER_AGENT, "Accept-Language": "en"},
            timeout=timeout,
            follow_redirects=True,
        )
        self._robots: dict[str, Robots] = {}
        self._down: dict[str, str] = {}  # origin -> why robots.txt couldn't be read
        self._last_hit: dict[str, float] = {}
        self._host_delay: dict[str, float] = {}

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "Fetcher":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def get_text(self, url: str, quick: bool = False) -> str:
        """quick: no retries and a 15 s timeout (for optional extras such as a
        programme's own website, where a slow site must not hold up the run)."""
        parts = urlsplit(url)
        origin = f"{parts.scheme}://{parts.netloc}"
        path = parts.path or "/"
        if parts.query:
            path += "?" + parts.query
        robots = self._robots_for(origin)
        if origin in self._down:
            raise SiteUnavailable(f"{origin}/robots.txt: {self._down[origin]} ({url})")
        if not robots.allowed(path):
            raise BlockedByRobots(url)

        last_error: Exception | None = None
        retries = 0 if quick else self.retries
        timeout = httpx.Timeout(15.0) if quick else httpx.USE_CLIENT_DEFAULT
        for attempt in range(retries + 1):
            self._wait(parts.netloc)
            try:
                resp = self._client.get(url, timeout=timeout)
                if resp.status_code in (429, 500, 502, 503, 504) and attempt < retries:
                    last_error = httpx.HTTPStatusError(
                        f"HTTP {resp.status_code}", request=resp.request, response=resp
                    )
                    time.sleep(self.delay * (attempt + 2))
                    continue
                resp.raise_for_status()
                return resp.text
            except httpx.TransportError as e:
                last_error = e
                time.sleep(self.delay * (attempt + 2))
        assert last_error is not None
        raise last_error

    def _robots_for(self, origin: str) -> Robots:
        if origin not in self._robots:
            host = urlsplit(origin).netloc
            self._wait(host)
            try:
                resp = self._client.get(origin + "/robots.txt")
                if resp.status_code >= 500:
                    # Server trouble: treat the whole site as off-limits this run.
                    text = "User-agent: *\nDisallow: /"
                    self._down[origin] = f"HTTP {resp.status_code}"
                elif resp.status_code >= 400:
                    text = ""  # no robots.txt means no restrictions
                else:
                    text = resp.text
            except httpx.TransportError as e:
                text = "User-agent: *\nDisallow: /"
                self._down[origin] = type(e).__name__
            robots = Robots.parse(text, ROBOTS_TOKEN)
            self._robots[origin] = robots
            if robots.crawl_delay > self.delay:
                # Honour the site's Crawl-delay (capped: a huge value would stall the run).
                self._host_delay[host] = min(robots.crawl_delay, MAX_CRAWL_DELAY)
        return self._robots[origin]

    def _wait(self, host: str) -> None:
        last = self._last_hit.get(host)
        if last is not None:
            remaining = self._host_delay.get(host, self.delay) - (time.monotonic() - last)
            if remaining > 0:
                time.sleep(remaining)
        self._last_hit[host] = time.monotonic()
