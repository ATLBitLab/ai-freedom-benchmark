#!/usr/bin/env python3
"""File one raw source into a brain checkout, per docs/BRAIN_AGENTS.md.

The library function `file_source()` stores exactly the bytes and metadata it
is given, so callers must screen first (capture_thread.py does). The CLI
REFUSES to file when the local rules (redact.py) would change the file text or
any metadata text field: screen the input, then run it again.

The id is "src-" + the first 12 hex of sha256(bytes). A matching id with a
different full sha256 is a prefix collision: nothing is filed.

Admitted in v1: UTF-8 text (no NUL bytes) up to 1 MiB, and PNG, JPEG, GIF or
WebP images. Anything else (PDF, archives, other binaries) is refused; file
the extracted text instead.

CLI:
  file_source.py <brain checkout> <file> --title T --type message|thread|note|doc|image|file|snapshot \
      --author A --created ISO --origin TEXT [--mime M] [--note N] [--supersedes src-...] [--redacted] [--name F]
Prints the id. Exit 0 when filed or a true duplicate, 1 when refused, 2 on a
collision, 3 when the input is not screened.
"""
import argparse, datetime, hashlib, json, mimetypes, os, shutil, subprocess, sys, tempfile, unicodedata

MAX_TEXT = 1024 * 1024  # v1 admits text up to 1 MiB, and images

IMAGE_MAGIC = {
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/gif": (b"GIF87a", b"GIF89a"),
    "image/webp": (b"RIFF",),  # plus "WEBP" at offset 8, checked below
}
TEXT_MIMES = ("application/json", "application/yaml", "application/x-yaml")
EXT_MIMES = {".md": "text/markdown", ".markdown": "text/markdown", ".yaml": "text/yaml", ".yml": "text/yaml",
             ".jsonl": "application/json", ".txt": "text/plain", ".webp": "image/webp"}

class Collision(Exception):
    pass

class Refused(Exception):
    pass

def safe_name(name):
    """One plain filename: no directories, no dot-files, not meta.json."""
    if (not isinstance(name, str) or not name or name.startswith(".") or name == "meta.json"
            or "/" in name or "\\" in name or len(name.encode("utf-8")) > 200
            or any(unicodedata.category(c).startswith("C") for c in name)):
        raise Refused(f"unsafe source filename {name!r}")
    return name

def admit(data, filename, mime):
    """Return the mime to record, or raise Refused (v1: UTF-8 text or an image)."""
    mime = (mime or EXT_MIMES.get(os.path.splitext(filename)[1].lower())
            or mimetypes.guess_type(filename)[0] or "")
    if mime.startswith("image/"):
        magic = IMAGE_MAGIC.get(mime)
        if not magic or not data.startswith(magic) or (mime == "image/webp" and data[8:12] != b"WEBP"):
            raise Refused(f"{filename}: not a PNG, JPEG, GIF or WebP image")
        return mime
    if data.startswith((b"%PDF-", b"PK\x03\x04", b"\x1f\x8b", b"7z\xbc\xaf")):
        raise Refused(f"{filename}: a PDF or archive, whatever its name; file extracted text instead")
    if len(data) > MAX_TEXT:
        raise Refused(f"{filename}: text over 1 MiB; file extracted text instead (BRAIN_AGENTS.md)")
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        raise Refused(f"{filename}: neither UTF-8 text nor an image; file extracted text instead")
    if b"\x00" in data:
        raise Refused(f"{filename}: contains NUL bytes, so it is not text")
    if mime and not (mime.startswith("text/") or mime in TEXT_MIMES):
        raise Refused(f"{filename}: {mime} is not text or an image; file extracted text instead")
    mime = mime or "text/plain"
    return mime

def _existing(d, digest):
    """Verify an already-filed source: same full sha256 and the file matches it."""
    sid = os.path.basename(d)
    try:
        old = json.load(open(os.path.join(d, "meta.json"), encoding="utf-8"))
    except FileNotFoundError:
        raise Collision(f"{sid}: directory exists without meta.json; filing nothing")
    if old.get("sha256") != digest:
        raise Collision(f"{sid}: existing sha256 differs; filing nothing")
    with open(os.path.join(d, safe_name(old.get("file"))), "rb") as f:
        if hashlib.sha256(f.read()).hexdigest() != digest:
            raise Collision(f"{sid}: existing file does not match its sha256; filing nothing")
    return sid

def file_source(repo, data, filename, meta):
    """Returns (id, new). Builds file + meta.json in a temp sibling directory,
    then renames it into place: a failed write leaves nothing behind, and when
    two identical filings race, the loser verifies the winner and returns its id."""
    filename = safe_name(filename)
    mime = admit(data, filename, meta.get("mime"))
    digest = hashlib.sha256(data).hexdigest()
    sid = "src-" + digest[:12]
    raw = os.path.join(repo, "raw")
    d = os.path.join(raw, sid)
    if os.path.exists(d):
        return _existing(d, digest), False
    os.makedirs(raw, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix=f".tmp-{sid}-", dir=raw)
    try:
        fp = os.path.join(tmp, filename)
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
            if v is not None:
                rec.setdefault(k, v)
        with open(os.path.join(tmp, "meta.json"), "w", encoding="utf-8") as f:
            json.dump(rec, f, indent=2, ensure_ascii=False)
            f.write("\n")
        try:
            os.rename(tmp, d)
        except OSError:
            if os.path.isdir(d):  # an identical filing won the race
                return _existing(d, digest), False
            raise
        tmp = None
        return sid, True
    finally:
        if tmp:
            shutil.rmtree(tmp, ignore_errors=True)

def unscreened(data, meta, rules):
    """Names of the inputs the rules would change; an empty list means screened."""
    from redact import screen
    bad = []
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        text = None
    if text is not None and screen(text, rules)[0] != text:
        bad.append("file")
    for k, v in meta.items():
        vals = v if isinstance(v, list) else [v]
        if any(isinstance(x, str) and screen(x, rules)[0] != x for x in vals):
            bad.append(k)
    return bad

def main():
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from redact import load_rules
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
    data = open(a.file, "rb").read()
    name = a.name or os.path.basename(a.file)
    # The output filename is published too (raw/<id>/<name>), so screen it with the rest.
    bad = unscreened(data, {**meta, "filename": name}, load_rules())
    if bad:
        print(f"NOT SCREENED: the rules would change {', '.join(bad)}; screen it and file again", file=sys.stderr)
        sys.exit(3)
    try:
        sid, new = file_source(a.repo, data, name, meta)
    except Collision as e:
        print(f"PREFIX COLLISION {e}", file=sys.stderr); sys.exit(2)
    except Refused as e:
        print(f"REFUSED {e}", file=sys.stderr); sys.exit(1)
    print(sid if new else f"{sid} (duplicate, not filed again)")

if __name__ == "__main__":
    main()
