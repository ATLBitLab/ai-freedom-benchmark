"""Screening helpers for brain sources (docs/BRAIN_AGENTS.md, "What never goes in").

Secret patterns are generic and live here. The personal-detail rules are specific
to what was removed, so they are NEVER committed: they load from a local JSON file,
by default `.brain-redactions.json` next to this file (gitignored), or the path in
$BRAIN_REDACTIONS.

Redactions file shape:
{
  "names": {"<64-hex pubkey>": "Display label for headers"},
  "carve_out": ["<64-hex pubkey>", ...],          # may be named (owner, BOLTy agents)
  "personal": [["<python regex>", "<replacement>"], ...]
}
"""
import json, os, re

SECRET_PATTERNS = [
    (re.compile(r"sk-[A-Za-z0-9_-]{10,}"), "[REDACTED: API key]"),
    (re.compile(r"nsec1[02-9ac-hj-np-z]{20,}"), "[REDACTED: private key]"),
    (re.compile(r"(?i)(authorization:\s*(?:bearer|nostr)\s+)[A-Za-z0-9._~+/=-]{16,}"), r"\1[REDACTED: auth header]"),
]

# Links out of a capture can lead past the screening (to the unscreened original
# message, an attachment that was not filed, another relay repo), so captures never
# keep them. Sources are cited by id instead.
LINK_PATTERNS = [
    (re.compile(r"!?\[([^\]]*)\]\(<?https://[^\s)>]+/media/[0-9a-f]{64}[^\s)>]*>?\)"), r"[attachment not filed: \1]"),
    (re.compile(r"https://[^\s)>`]+/media/[0-9a-f]{64}(\.[A-Za-z0-9]+)?"), "[attachment URL removed]"),
    (re.compile(r"https://[^\s)>`]+/git/[0-9a-f]{64}/[A-Za-z0-9._-]+"), "[relay repo URL removed]"),
    (re.compile(r"buzz://[a-z]+\?[^\s)>`\]]+"), "[Buzz link removed]"),
    (re.compile(r"nostr:n(?:event|ote|addr)1[02-9ac-hj-np-z]+"), "[Buzz link removed]"),
]

def load_rules(path=None):
    path = path or os.environ.get("BRAIN_REDACTIONS") or os.path.join(os.path.dirname(__file__), ".brain-redactions.json")
    if not os.path.exists(path):
        raise SystemExit(f"no redactions file at {path}; create it (see redact.py) before filing anything")
    raw = json.load(open(path, encoding="utf-8"))
    return {
        "names": raw.get("names", {}),
        "carve_out": set(raw.get("carve_out", [])),
        "personal": [(re.compile(p), r) for p, r in raw.get("personal", [])],
    }

def screen(text, rules):
    """Return (screened_text, categories) where categories is a sorted list of
    categorical labels for what was removed. Never returns the removed values."""
    cats = set()
    for p, r in SECRET_PATTERNS:
        text, n = p.subn(r, text)
        if n:
            cats.add("API key removed" if "API" in r else "secret removed")
    for p, r in LINK_PATTERNS:
        text, n = p.subn(r, text)
        if n:
            cats.add("links removed")
    for p, r in rules["personal"]:
        text, n = p.subn(r, text)
        if n:
            cats.add("personal details removed")
    return text, sorted(cats)

def note(cats, extra=""):
    body = ", ".join(cats) if cats else "nothing removed"
    return f"Screened: {body}." + (f" {extra}" if extra else "")
