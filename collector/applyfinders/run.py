"""Entry point: python -m applyfinders.run [--only jobsacuk] [--max-pages 1] [--dry-run] [--ingest]

Prints each NEW posting as one JSON object per line on stdout (or to --out),
and a per-source summary on stderr. With --ingest, sends them to the bot instead.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path

import yaml

from . import ingest_client
from .adapters import ADAPTERS, SourceConfig
from .http import Fetcher
from .models import Posting
from .pipeline import process
from .store import SeenStore

HERE = Path(__file__).resolve().parent.parent  # collector/


@dataclass
class SourceResult:
    source_id: str
    new: int = 0
    duplicates: int = 0
    skipped: int = 0  # no academic level (admin, finance jobs...), closed, or not open to our users
    error: str | None = None


def load_sources(path: Path) -> list[SourceConfig]:
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return [SourceConfig(**entry) for entry in raw.get("sources", [])]


def collect(
    sources: list[SourceConfig], fetcher, store: SeenStore, max_pages: int | None = None,
    refresh: set[str] | None = None,
) -> tuple[list[Posting], list[SourceResult]]:
    """refresh: source ids whose items are all re-read and re-sent, even ones seen
    before (the bot updates the postings it already has, e.g. with new details)."""
    postings: list[Posting] = []
    results: list[SourceResult] = []
    for source in sources:
        result = SourceResult(source.id)
        results.append(result)
        adapter_cls = ADAPTERS.get(source.adapter)
        if adapter_cls is None:
            result.error = f"unknown adapter {source.adapter!r}"
            continue
        if max_pages is not None:
            source.params = {**source.params, "max_pages": max_pages}
        adapter = adapter_cls(source, fetcher)
        batch: list[Posting] = []
        try:
            again = source.id in (refresh or set())
            for raw in adapter.fetch(lambda ext_id, sid=source.id: not again and store.known(sid, ext_id)):
                batch.append(process(raw, source))
        except Exception as e:  # one broken source must not stop the others
            result.error = f"{type(e).__name__}: {e}"
        # Keep what was parsed before an error: those items are valid.
        for p in batch:
            if not p.level or p.hints.get("drop"):
                result.skipped += 1
            elif store.is_duplicate(p) or any(q.fingerprint == p.fingerprint for q in postings):
                result.duplicates += 1
            else:
                postings.append(p)
                result.new += 1
            store.add(p)
    return postings, results


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--sources", type=Path, default=HERE / "sources.yaml")
    ap.add_argument("--state", type=Path, default=HERE / "state" / "seen.sqlite")
    ap.add_argument("--only", nargs="*", help="source ids to run (default: all enabled)")
    ap.add_argument("--max-pages", type=int, help="override max_pages for paginated sources")
    ap.add_argument("--dry-run", action="store_true", help="don't remember what was seen")
    ap.add_argument("--out", type=Path, help="write JSON lines here instead of stdout")
    ap.add_argument("--refresh", nargs="*", default=[],
                    help="source ids to re-read completely; postings already sent are\n"
                         "sent again so the bot can update them (new details, deadlines)")
    ap.add_argument("--delay", type=float, default=2.0, help="seconds between requests per host")
    ap.add_argument("--ingest", action="store_true",
                    help="send new postings to the bot (needs INGEST_URL and INGEST_SECRET env vars);\n"
                         "the seen-state is saved only if sending succeeds")
    args = ap.parse_args(argv)

    sources = [s for s in load_sources(args.sources) if s.enabled]
    if args.only:
        sources = [s for s in sources if s.id in args.only]
    if not sources:
        print("no sources selected", file=sys.stderr)
        return 2

    ingest_url = os.environ.get("INGEST_URL", "").strip()
    ingest_secret = os.environ.get("INGEST_SECRET", "").strip()
    if args.ingest and not (ingest_url and ingest_secret):
        print("--ingest needs INGEST_URL and INGEST_SECRET environment variables", file=sys.stderr)
        return 2

    store = SeenStore(":memory:" if args.dry_run else args.state)
    exit_code = 0
    try:
        with Fetcher(delay_seconds=args.delay) as fetcher:
            postings, results = collect(sources, fetcher, store, args.max_pages, set(args.refresh))

        if args.ingest:
            health = [{"source_id": r.source_id, "items": r.new, "error": r.error} for r in results]
            try:
                totals = ingest_client.send(
                    ingest_url, ingest_secret, [p.to_dict() for p in postings], health
                )
                print(f"ingest: sent={totals.sent} inserted={totals.inserted} queued={totals.queued}",
                      file=sys.stderr)
            except ingest_client.IngestError as e:
                # Don't remember these postings as seen: the next run retries them.
                print(f"ingest FAILED: {e}", file=sys.stderr)
                return 1
        store.commit()
    finally:
        store.close()

    if args.out or not args.ingest:
        out = args.out.open("w", encoding="utf-8") if args.out else sys.stdout
        try:
            for p in postings:
                out.write(json.dumps(p.to_dict(), ensure_ascii=False) + "\n")
        finally:
            if args.out:
                out.close()

    for r in results:
        status = f"ERROR {r.error}" if r.error else "ok"
        print(f"{r.source_id:<20} new={r.new:<4} duplicates={r.duplicates:<4} "
              f"skipped={r.skipped:<4} {status}",
              file=sys.stderr)
    if all(r.error for r in results):
        exit_code = 1
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
