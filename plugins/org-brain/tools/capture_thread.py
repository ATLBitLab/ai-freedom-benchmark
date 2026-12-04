#!/usr/bin/env python3
"""Capture a Buzz thread as a screened `thread` source.

  buzz messages thread --channel <uuid> --event <root id> --limit 500 > t.json
  capture_thread.py <brain checkout> t.json --title "..." --channel-name NAME [--added-by NAME]

Messages are copied verbatim, oldest first, each with author label and UTC time,
then screened with redact.py (secrets, links, local personal rules). The whole
document is screened, title and author labels included, and so is every
metadata text field (title, author, origin with the channel name, added_by).
No message, attachment or repo links are kept; the origin names the channel.
Authors outside the carve-out get no author_pubkey. Prints the id.
"""
import argparse, datetime, json, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from redact import load_rules, screen, note
from file_source import file_source, Collision

def ts(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("repo"); ap.add_argument("thread_json")
    ap.add_argument("--title", required=True); ap.add_argument("--channel-name", required=True)
    ap.add_argument("--added-by", default="")
    a = ap.parse_args()
    rules = load_rules()
    msgs = sorted(json.load(open(a.thread_json)), key=lambda m: m["created_at"])
    origin = f"Captured from the {a.channel_name} channel on Buzz, {ts(msgs[-1]['created_at'])[:10]}."
    label = lambda pk: rules["names"].get(pk, "Contributor")
    out = [f"# {a.title}", "", "Thread captured verbatim from Buzz, then screened. Links removed.",
           f"Messages: {len(msgs)}, {ts(msgs[0]['created_at'])} to {ts(msgs[-1]['created_at'])}", ""]
    for m in msgs:
        out += ["---", "", f"### {label(m['pubkey'])} · {ts(m['created_at'])}", "", m["content"], ""]
    # Screen the whole document (title, author labels and bodies), then every
    # published metadata text field, so a detail can't survive outside a body.
    doc, cats = screen("\n".join(out), rules)
    cats = set(cats)
    first = msgs[0]
    meta = {"title": a.title, "type": "thread" if len(msgs) > 1 else "message",
            "author": label(first["pubkey"]), "created": ts(first["created_at"]),
            "mime": "text/markdown", "origin": origin, "added_by": a.added_by}
    for k in ("title", "author", "origin", "added_by"):
        meta[k], c = screen(meta[k], rules); cats.update(c)
    meta["redacted"] = bool(cats)
    meta["note"] = note(sorted(cats), "Attachments not filed.")
    if first["pubkey"] in rules["carve_out"]:
        meta["author_pubkey"] = first["pubkey"]
    try:
        sid, new = file_source(a.repo, doc.encode(), "thread.md", meta)
    except Collision as e:
        print(f"PREFIX COLLISION {e}", file=sys.stderr); sys.exit(2)
    print(sid if new else f"{sid} (duplicate, not filed again)")

if __name__ == "__main__":
    main()
