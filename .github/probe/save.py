"""Save raw pages for parser development."""
import re, sys
from pathlib import Path
from applyfinders.http import Fetcher
out = Path("/tmp/raw"); out.mkdir(exist_ok=True)
urls = [l.split("#")[0].strip() for l in Path("../.github/probe/save.txt").read_text().splitlines()]
with Fetcher(delay_seconds=1, retries=0) as f:
    for u in filter(None, urls):
        name = re.sub(r"[^a-z0-9]+", "_", u.lower())[8:90]
        try:
            (out / name).write_text(f.get_text(u), encoding="utf-8"); print("saved", name)
        except Exception as e:
            print("FAIL", u, type(e).__name__, str(e)[:100])
