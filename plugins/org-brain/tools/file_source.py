#!/usr/bin/env python3
"""File one raw source into a brain checkout, per docs/BRAIN_AGENTS.md.

Screen and redact BEFORE calling this: it hashes and commits exactly the bytes
it is given. The id is "src-" + the first 12 hex of sha256(bytes). A matching
id with a different full sha256 is a prefix collision: nothing is filed.

CLI:
  file_source.py <brain checkout> <file> --title T --type message|thread|note|doc|image|file|snapshot \
      --author A --created ISO --origin URL [--mime M] [--note N] [--supersedes src-...] [--redacted] [--name F]
Prints the id. Exit 0 when filed or a true duplicate, 2 on a collision.
"""
import argparse, datetime, hashlib, json, mimetypes, os, subprocess, sys

MAX_TEXT = 1024 * 1024  # v1 admits text up to 1 MiB, and images

class Collision(Exception):
    pass

def file_source(repo, data, filename, meta):
    digest = hashlib.sha256(data).hexdigest()
    sid = "src-" + digest[:12]
    d = os.path.join(repo, "raw", sid)
    mp = os.path.join(d, "meta.json")
    if os.path.exists(mp):
        old = json.load(open(mp, encoding="utf-8"))
        if old.get("sha256") != digest:
            raise Collision(f"{sid}: existing sha256 differs; filing nothing")
        return sid, False
    mime = meta.get("mime") or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    if not mime.startswith("image/") and len(data) > MAX_TEXT:
        raise SystemExit(f"{filename}: over 1 MiB; file extracted text instead (BRAIN_AGENTS.md)")
    os.makedirs(d)
    fp = os.path.join(d, filename)
    with open(fp, "wb") as f:
        f.write(data)
    blob = subprocess.check_output(["git", "hash-object", fp], text=True).strip()
    rec = {"id": sid, "title": meta["title"], "type": meta["type"], "author": meta.get("author", ""),
           **({"author_pubkey": meta["author_pubkey"]} if meta.get("author_pubkey") else {}),
           "created": meta.get("created", ""),
           "added": meta.get("added") or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
           "added_by": meta.get("added_by", ""), "sha256": digest, "mime": mime,
           "origin": meta.get("origin", ""), "supersedes": meta.get("supersedes"),
           "redacted": bool(meta.get("redacted")), "note": meta.get("note", ""),
           "file": filename, "blob": blob}
    for k, v in meta.items():
        if v is not None or k == "supersedes":
            rec.setdefault(k, v)
    with open(mp, "w", encoding="utf-8") as f:
        json.dump(rec, f, indent=2, ensure_ascii=False)
        f.write("\n")
    return sid, True

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("repo"); ap.add_argument("file")
    for k in ("title", "type", "author", "created", "origin"):
        ap.add_argument(f"--{k}", required=True)
    for k in ("mime", "note", "supersedes", "name", "author-pubkey", "added-by"):
        ap.add_argument(f"--{k}")
    ap.add_argument("--redacted", action="store_true")
    a = ap.parse_args()
    meta = {"title": a.title, "type": a.type, "author": a.author, "created": a.created, "origin": a.origin,
            "mime": a.mime, "note": a.note or "", "supersedes": a.supersedes, "redacted": a.redacted,
            "author_pubkey": a.author_pubkey, "added_by": a.added_by or ""}
    try:
        sid, new = file_source(a.repo, open(a.file, "rb").read(), a.name or os.path.basename(a.file), meta)
    except Collision as e:
        print(f"PREFIX COLLISION {e}", file=sys.stderr); sys.exit(2)
    print(sid if new else f"{sid} (duplicate, not filed again)")

if __name__ == "__main__":
    main()
