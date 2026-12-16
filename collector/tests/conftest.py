from pathlib import Path

import pytest

FIXTURES = Path(__file__).parent / "fixtures"


class FakeFetcher:
    """Serves fixture files by URL; records what was requested."""

    def __init__(self, pages: dict[str, str]):
        self.pages = pages
        self.requested: list[str] = []

    def get_text(self, url: str) -> str:
        self.requested.append(url)
        if url not in self.pages:
            raise AssertionError(f"unexpected request: {url}")
        return self.pages[url]


@pytest.fixture
def fixture_text():
    def read(name: str) -> str:
        return (FIXTURES / name).read_text(encoding="utf-8")

    return read
