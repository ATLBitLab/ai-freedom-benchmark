#!/usr/bin/env python3
"""Turn article drafts that cite sources by key into wiki pages.

Drafts cite as [S:key] or [S:key1; S:key2]; a JSON map gives key -> source id.
The script swaps in [src-...] ids and writes `updated` and an exact `sources`
list into the frontmatter, so build-index.mjs --check agrees with the body.

  build_wiki.py <drafts dir> <keys.json> <brain checkout>
"""
import datetime, json, os, re, sys

def main():
    drafts, keys_path, repo = sys.argv[1:4]
    ids = json.load(open(keys_path))
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    os.makedirs(os.path.join(repo, "wiki"), exist_ok=True)
    for fn in sorted(f for f in os.listdir(drafts) if f.endswith(".md")):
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
