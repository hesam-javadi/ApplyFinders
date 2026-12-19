"""Country x level table from collector JSON lines."""
import json, sys
from collections import Counter, defaultdict

COUNTRIES = "SE NO DK FI IS DE AT CH NL BE LU FR GB IE IT ES PT GR CY MT PL CZ SK HU SI HR EE LV LT RO BG US CA AU NZ JP KR CN HK TW SG MY TR AE QA SA OM".split()
LEVELS = ["masters", "phd", "postdoc", "ra", "faculty", "scholarship"]
by = defaultdict(Counter)
src = defaultdict(Counter)
n = 0
for line in open(sys.argv[1], encoding="utf-8"):
    p = json.loads(line); n += 1
    cs = p.get("countries") or ([p["country"]] if p.get("country") else ["??"])
    for c in set(cs):
        for l in (p.get("level") or ["none"]):
            by[c][l] += 1
        src[c][p["source_id"]] += 1
print(f"postings: {n}")
print("cc  " + " ".join(f"{l[:7]:>7}" for l in LEVELS) + "  sources")
for c in COUNTRIES + sorted(set(by) - set(COUNTRIES)):
    row = by.get(c, Counter())
    print(f"{c:<3} " + " ".join(f"{row[l]:>7}" for l in LEVELS) + "  " +
          ", ".join(f"{k}:{v}" for k, v in src[c].most_common()))
