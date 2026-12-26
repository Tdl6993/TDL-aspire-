"""Privacy gate for shared Brain pages.

Reject content that looks like net profit figures or credentials before
writing to shared / promoted pages.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

NET_PROFIT_PATTERNS = [
    re.compile(r"\bnet\s+profit\b", re.I),
    re.compile(r"\bprofit\s*(margin|after\s*tax|before\s*tax)\b", re.I),
    re.compile(r"\b(ebitda|net\s+income)\b", re.I),
    re.compile(r"\bgross\s+margin\s*[:$]", re.I),
]

CREDENTIAL_PATTERNS = [
    re.compile(r"\b(password|passwd|pwd)\s*[:=]\s*\S+", re.I),
    re.compile(r"\b(api[_-]?key|secret[_-]?key|access[_-]?token)\s*[:=]\s*\S+", re.I),
    re.compile(r"\bBearer\s+[A-Za-z0-9\-._~+/]+=*", re.I),
    re.compile(r"\b(sk|pk)[-_]live[-_][A-Za-z0-9]+", re.I),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
]


@dataclass(frozen=True)
class PrivacyResult:
    ok: bool
    reasons: tuple[str, ...] = ()


def check_shared_page_privacy(text: str) -> PrivacyResult:
    reasons: list[str] = []
    body = text or ""
    for pat in NET_PROFIT_PATTERNS:
        if pat.search(body):
            reasons.append(f"net-profit pattern: {pat.pattern}")
            break
    for pat in CREDENTIAL_PATTERNS:
        if pat.search(body):
            reasons.append(f"credential pattern: {pat.pattern}")
            break
    if reasons:
        return PrivacyResult(ok=False, reasons=tuple(reasons))
    return PrivacyResult(ok=True)
