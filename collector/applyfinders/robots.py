"""Minimal robots.txt matcher with Google semantics.

Python's urllib.robotparser ignores `*` and `$` wildcards, which many academic
job boards use (e.g. `Disallow: /unijobs/jobsrss/*`), so it would wrongly allow
paths that the site has asked bots to skip.

Rules: pick the group for our user agent (or `*`), then the longest matching
pattern wins; on a tie, Allow wins.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field


@dataclass
class _Rule:
    allow: bool
    pattern: str
    regex: re.Pattern[str]


@dataclass
class Robots:
    rules: list[_Rule] = field(default_factory=list)
    # Seconds between requests the site asks for (Crawl-delay in our group), or 0.
    crawl_delay: float = 0.0

    @classmethod
    def parse(cls, text: str, user_agent: str) -> "Robots":
        ua = user_agent.lower()
        groups: list[tuple[list[str], list[_Rule], float]] = []
        agents: list[str] = []
        rules: list[_Rule] = []
        delay = 0.0
        last_was_agent = False

        for raw in text.splitlines():
            line = raw.split("#", 1)[0].strip()
            if ":" not in line:
                continue
            key, value = (p.strip() for p in line.split(":", 1))
            key = key.lower()
            if key == "user-agent":
                if not last_was_agent and (agents or rules or delay):
                    groups.append((agents, rules, delay))
                    agents, rules, delay = [], [], 0.0
                agents.append(value.lower())
                last_was_agent = True
            elif key in ("allow", "disallow"):
                last_was_agent = False
                if not agents:
                    continue
                if key == "disallow" and value == "":
                    continue  # "Disallow:" with no path allows everything
                rules.append(_Rule(key == "allow", value, _to_regex(value)))
            elif key == "crawl-delay":
                last_was_agent = False
                if agents:
                    try:
                        delay = max(delay, float(value))
                    except ValueError:
                        pass
            else:
                last_was_agent = False
        if agents or rules:
            groups.append((agents, rules, delay))

        specific = [(r, d) for a, r, d in groups if any(x != "*" and x in ua for x in a)]
        chosen = specific or [(r, d) for a, r, d in groups if "*" in a]
        return cls([rule for r, _ in chosen for rule in r], max((d for _, d in chosen), default=0.0))

    def allowed(self, path_and_query: str) -> bool:
        best: _Rule | None = None
        for rule in self.rules:
            if not rule.regex.match(path_and_query):
                continue
            if (
                best is None
                or len(rule.pattern) > len(best.pattern)
                or (len(rule.pattern) == len(best.pattern) and rule.allow)
            ):
                best = rule
        return best is None or best.allow


def _to_regex(pattern: str) -> re.Pattern[str]:
    anchored = pattern.endswith("$")
    body = pattern[:-1] if anchored else pattern
    regex = "".join(".*" if ch == "*" else re.escape(ch) for ch in body)
    return re.compile(regex + ("$" if anchored else ""))
