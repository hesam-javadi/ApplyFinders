"""Dry-run summary of new sources against the two live profiles (same rules as bot/src/match.ts)."""
import json, sys
from datetime import date
EU = set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split())
P = {
  "P1 masters/schol CS+design": dict(levels={"masters","scholarship"}, fields=set("cs.se cs.theory cs.data cs.ml hum.design hum.graphic hum.music hum.arthistory math.stats cs.cv cs.nlp cs.robotics cs.security cs.systems cs.quantum".split()), countries=set(), funded=False),
  "P2 phd/ra music+design W.EU": dict(levels={"phd","ra"}, fields={"hum.music","hum.design"}, countries=set("DE AT CH NL BE LU FR GB IE IT ES PT GR CY MT".split()), funded=True),
}
today = date.today()
def ok(p, x):
    if not set(x["level"]) & p["levels"]: return False
    cs = x.get("countries") or ([x["country"]] if x.get("country") else [])
    if p["countries"] and not any((c == "EU" and p["countries"] & EU) or c in p["countries"] for c in cs): return False
    if p["funded"] and x.get("funded") is False: return False
    if x.get("deadline") and (date.fromisoformat(x["deadline"][:10]) - today).days < 7: return False
    fs = x.get("fields") or []
    return "all" in fs or any(f in p["fields"] or f.split(".")[0] in p["fields"] for f in fs)
rows = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8")]
for x in rows:
    hit = [k[:2] for k, p in P.items() if ok(p, x)]
    print(f"{x['source_id']:<22} {','.join(x['level']):<22} {','.join(x.get('fields') or []):<22} f={x.get('funded')!s:<5} dl={x.get('deadline')} {'+'.join(hit) or '-':<6} {x['title'][:90]}")
for k, p in P.items():
    print(k, "matches:", sum(ok(p, x) for x in rows), "of", len(rows))
# r2
