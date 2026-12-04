#!/usr/bin/env python3
"""Turn article drafts that cite sources by key into wiki pages.

Drafts cite as [S:key] or [S:key1; S:key2]; a JSON map gives key -> source id.
The script swaps in [src-...] ids and writes `updated` and an exact `sources`
list into the frontmatter, so build-index.mjs --check agrees with the body.

Articles are written by people or agents, not captured, so the script does not
redact them: it REFUSES (exit 3, nothing written) when the local rules
(redact.py) would change any draft, including its frontmatter. Fix the draft.

  build_wiki.py <drafts dir> <keys.json> <brain checkout>
"""
import datetime, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from redact import load_rules, screen

def main():
    drafts, keys_path, repo = sys.argv[1:4]
    ids = json.load(open(keys_path))
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    rules = load_rules()
    names = sorted(f for f in os.listdir(drafts) if f.endswith(".md"))
    # Filenames become wiki/<name>, so they are screened like the drafts.
    bad_names = [fn for fn in names if screen(fn, rules)[0] != fn]
    bad = [f"{len(bad_names)} draft filename(s)"] if bad_names else []
    bad += [fn for fn in names if fn not in bad_names and screen(open(os.path.join(drafts, fn), encoding="utf-8").read(), rules)[0]
           != open(os.path.join(drafts, fn), encoding="utf-8").read()]
    if bad:
        print(f"NOT SCREENED: the rules would change {', '.join(bad)}; nothing written", file=sys.stderr)
        sys.exit(3)
    os.makedirs(os.path.join(repo, "wiki"), exist_ok=True)
    for fn in names:
        s = open(os.path.join(drafts, fn), encoding="utf-8").read()
        def cite(m):
            keys = [k.strip().removeprefix("S:") for k in m.group(1).split(";")]
            bad = [k for k in keys if k not in ids]
            if bad:
                sys.exit(f"{fn}: unknown source keys {bad}")
            return "[" + "; ".join(ids[k] for k in keys) + "]"
        s = re.sub(r"\[(S:[^\]]+)\]", cite, s)
        used = list(dict.fromkeys(re.findall(r"src-[0-9a-f]{12}", s)))
        s = re.sub(r"\n(updated|sources):.*", "", s)
        s = s.replace("\n---\n", f'\nupdated: "{now}"\nsources: [{", ".join(used)}]\n---\n', 1)
        open(os.path.join(repo, "wiki", fn), "w", encoding="utf-8").write(s)
        print(fn, len(used))

if __name__ == "__main__":
    main()
