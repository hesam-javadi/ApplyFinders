import re
from applyfinders.http import Fetcher
from applyfinders.adapters.sitemap_jobposting import job_urls, parse_job_page
with Fetcher() as f:
    sm = f.get_text("https://www.academictransfer.com/sitemap-vacancies.xml")
    urls = job_urls(sm, re.compile(r"/en/jobs/(\d+)/"))
    print("URLS", len(urls), urls[:3])
    for jid, u in urls[:2]:
        h = f.get_text(u)
        for b in re.findall(r'<script[^>]*ld\+json[^>]*>(.*?)</script>', h, re.S):
            print("LD", b[:1500])
        print("PARSED", parse_job_page(h, u, jid, "at"))
