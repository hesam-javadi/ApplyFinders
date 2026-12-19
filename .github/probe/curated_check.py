"""For each candidate curated entry: fetch result and the deadline the watcher would find."""
from datetime import date
from pathlib import Path
import yaml
from applyfinders import details as dp
from applyfinders.http import Fetcher, BlockedByRobots

entries = yaml.safe_load(Path("../.github/probe/candidates.yaml").read_text())["entries"]
with Fetcher(delay_seconds=0.5, retries=0) as f:
    for e in entries:
        try:
            f.get_text(e["url"])
            found, dl = dp.read_site(f, e["url"], date.today(), follow=1)
            print(f"{'DEADLINE' if dl else 'nodate  '} {dl} {e['countries']} {e['url']} keys={sorted(found)}")
        except BlockedByRobots:
            print(f"ROBOTS   {e['countries']} {e['url']}")
        except Exception as ex:
            print(f"FAIL     {e['countries']} {e['url']} {type(ex).__name__}: {str(ex)[:100]}")
