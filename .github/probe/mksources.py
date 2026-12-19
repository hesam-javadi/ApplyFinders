"""Sources for the coverage probe: bigger samples from the job boards, DAAD off (maintenance)."""
import sys
from pathlib import Path
import yaml

src = yaml.safe_load(Path("sources.yaml").read_text())
extra = Path("../.github/probe/extra_sources.yaml")
if extra.exists():
    src["sources"] += yaml.safe_load(extra.read_text())["sources"]
for s in src["sources"]:
    p = s.setdefault("params", {}) or {}
    s["params"] = p
    if s["adapter"] == "sitemap_jobposting":
        p["max_new"] = int(sys.argv[1]) if len(sys.argv) > 1 else 250
    if s["id"] == "jobsacuk":
        p["max_pages"] = 10
    if s["id"] in ("daad",):
        s["enabled"] = False
yaml.safe_dump(src, sys.stdout, allow_unicode=True, sort_keys=False)
