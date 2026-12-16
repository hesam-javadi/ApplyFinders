from collections.abc import Iterator

from applyfinders.adapters.base import ADAPTERS, Adapter, SourceConfig
from applyfinders.models import Posting
from applyfinders.run import collect
from applyfinders.store import SeenStore


class ListAdapter(Adapter):
    """Yields postings given in params; raises if params say so."""

    def fetch(self, known) -> Iterator[Posting]:
        for title, inst in self.source.params["items"]:
            ext = title.lower().replace(" ", "-")
            if not known(ext):
                yield Posting(self.source.id, ext, f"https://{self.source.id}/{ext}", title,
                              institution=inst)
        if self.source.params.get("fail"):
            raise RuntimeError("site changed")


ADAPTERS["list"] = ListAdapter


def src(id, items, fail=False):
    return SourceConfig(id, "list", {"items": items, "fail": fail})


def test_new_then_nothing_new():
    store = SeenStore(":memory:")
    sources = [src("a", [("PhD in Robotics", "TU Delft")])]
    postings, results = collect(sources, fetcher=None, store=store)
    assert [p.title for p in postings] == ["PhD in Robotics"]
    assert results[0].new == 1

    postings, results = collect(sources, fetcher=None, store=store)
    assert postings == [] and results[0].new == 0


def test_cross_source_duplicate_and_non_academic_skipped():
    store = SeenStore(":memory:")
    sources = [
        src("a", [("PhD in Robotics", "TU Delft"), ("Finance Manager", "TU Delft")]),
        src("b", [("PhD in robotics", "TU Delft")]),
    ]
    postings, results = collect(sources, fetcher=None, store=store)
    assert [p.source_id for p in postings] == ["a"]
    assert results[0].skipped == 1
    assert results[1].duplicates == 1


def test_broken_source_keeps_parsed_items_and_others_run():
    store = SeenStore(":memory:")
    sources = [
        src("broken", [("Postdoc in Chemistry", "KTH")], fail=True),
        src("ok", [("Lecturer in Law", "UCL")]),
    ]
    postings, results = collect(sources, fetcher=None, store=store)
    assert {p.source_id for p in postings} == {"broken", "ok"}
    assert results[0].error == "RuntimeError: site changed"
    assert results[1].error is None


def test_unknown_adapter_is_reported():
    _, results = collect([SourceConfig("x", "nope")], fetcher=None, store=SeenStore(":memory:"))
    assert results[0].error == "unknown adapter 'nope'"
