"""Status + robots verdict for candidate source URLs (one line each)."""
import re, sys
from pathlib import Path
from applyfinders.http import Fetcher, BlockedByRobots

urls = [l.split("#")[0].strip() for l in Path("../.github/probe/urls.txt").read_text().splitlines()]
with Fetcher(delay_seconds=0.5, retries=0) as f:
    for u in filter(None, urls):
        try:
            t = f.get_text(u)
            kind = "xml" if t.lstrip().startswith("<?xml") or "<rss" in t[:500] or "<urlset" in t[:2000] else "html"
            extra = ""
            if kind == "xml":
                extra = f"locs={t.count('<loc>')} items={t.count('<item>')} sample={re.findall(r'<loc>([^<]+)', t)[:3]}"
            else:
                extra = f"jsonld_job={'JobPosting' in t} title={re.search(r'<title[^>]*>([^<]{0,80})', t).group(1).strip() if re.search(r'<title[^>]*>([^<]{0,80})', t) else ''!r}"
            print(f"OK   {len(t):>8} {kind} {u} {extra}")
            if kind == "xml" and "--deep" in sys.argv:
                for loc in re.findall(r'<loc>([^<]+)', t)[1:3]:
                    try:
                        h = f.get_text(loc)
                        m = re.search(r'addressCountry[^,}]{0,80}', h)
                        print(f"     PAGE {loc} JobPosting={'JobPosting' in h} {m.group(0) if m else ''}")
                    except Exception as e:
                        print(f"     PAGE {loc} FAIL {type(e).__name__} {str(e)[:80]}")
                if "<item>" in t:
                    items = re.findall(r'<item>(.*?)</item>', t, re.S)[:2]
                    for it in items:
                        print("     ITEM " + re.sub(r"\s+", " ", it)[:700])
            if len(t) < 3000: print("     BODY " + t[:1500].replace("\n", " | "))
        except BlockedByRobots:
            print(f"ROBOTS          {u}")
        except Exception as e:
            print(f"FAIL            {u} {type(e).__name__}: {str(e)[:120]}")
