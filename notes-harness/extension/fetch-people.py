#!/usr/bin/env python3
# python3 fetch-people.py : downloads the people pack source from English Wikipedia and Wikidata.
# Standard library only. One request a second, as the Wikimedia API asks; takes a few minutes.
import json, os, sys, time, urllib.request, urllib.parse
UA = {"User-Agent": "notes-extension-build/0.1 (research prototype; AI Freedom Benchmark notes-harness)", "Accept": "application/json"}
def get(url, params, tries=6):
    for i in range(tries):
        try:
            req = urllib.request.Request(url + "?" + urllib.parse.urlencode(params), headers=UA)
            with urllib.request.urlopen(req, timeout=90) as r: return json.load(r)
        except Exception as e:
            wait = 5 * (i + 1); print("retry", e, "in", wait, file=sys.stderr); time.sleep(wait)
    raise SystemExit("failed " + url)

# Output: people.json (input for build-people.mjs, not committed): people from the categories below, the first
# sentences of their article, Chinese names, and a few Wikidata facts.
WP = "https://en.wikipedia.org/w/api.php"; WD = "https://www.wikidata.org/w/api.php"
def call(url, p):
    time.sleep(1.0); p = dict(p, format="json", formatversion=2); return get(url, p)
CATS = {  # category -> group shown in the note. Only political categories: a mixed one ("prisoners sentenced
  # to death") also holds ordinary criminals, and the wrong-label check would then fire on them.
  "Chinese dissidents": "dissident", "Chinese human rights activists": "activist", "Chinese democracy activists": "activist",
  "1989 Tiananmen Square protesters": "dissident", "Anti–People's Republic of China activists": "dissident", "Weiquan movement": "activist",
  "Signatories of Charter 08": "activist", "Chinese women's rights activists": "activist", "Chinese feminists": "activist",
  "Chinese whistleblowers": "whistleblower", "Chinese investigative journalists": "journalist", "Journalists imprisoned in China": "journalist",
  "Chinese exiles": "exile", "Falun Gong practitioners": "activist",
  "Political prisoners in China": "prisoner", "Prisoners who died in Chinese detention": "prisoner",
  "Amnesty International prisoners of conscience held by China": "prisoner",
  "Hong Kong democracy activists": "activist", "Hong Kong activists": "activist", "Hong Kong women activists": "activist",
  "Pro-democracy camp (Hong Kong)": "activist", "Hong Kong pan-democrats": "activist",
  "Political prisoners held by Hong Kong": "prisoner", "People convicted under the Hong Kong national security law": "prisoner",
  "Uyghur activists": "activist", "Uyghur human rights activists": "activist", "East Turkestan independence activists": "activist",
  "Tibetan activists": "activist", "Tibetan human rights activists": "activist", "Tibetan women activists": "activist", "Tibetan dissidents": "dissident",
  "General secretaries and Chairmen of the Chinese Communist Party": "official", "Premiers of the People's Republic of China": "official",
  **{f"Members of the {n} Politburo Standing Committee of the Chinese Communist Party": "official" for n in ["10th", "11th", "12th", "13th", "14th", "15th", "16th", "17th", "18th", "19th", "20th"]},
}
pages = {}
for cat, group in CATS.items():
    cont = {}
    n = 0
    while True:
        d = call(WP, dict({"action": "query", "list": "categorymembers", "cmtitle": "Category:" + cat, "cmtype": "page", "cmnamespace": 0, "cmlimit": 500}, **cont))
        for m in d.get("query", {}).get("categorymembers", []):
            pages.setdefault(m["title"], {"title": m["title"], "groups": set()})["groups"].add(group); n += 1
        if "continue" not in d: break
        cont = d["continue"]
    print(f"{n:5} {cat}", file=sys.stderr)
titles = sorted(pages)
print(len(titles), "pages", file=sys.stderr)
# Intros, Wikidata id, Chinese title.
for i in range(0, len(titles), 20):
    chunk = titles[i:i + 20]
    d = call(WP, {"action": "query", "titles": "|".join(chunk), "prop": "extracts|pageprops|langlinks", "exintro": 1, "explaintext": 1,
                  "exsentences": 3, "exlimit": 20, "ppprop": "wikibase_item", "lllang": "zh", "lllimit": 500, "redirects": 1})
    q = d.get("query", {})
    back = {r["to"]: r["from"] for r in q.get("redirects", [])}
    for p in q.get("pages", []):
        t = back.get(p["title"], p["title"])
        if t not in pages: continue
        pages[t].update(extract=p.get("extract", ""), qid=p.get("pageprops", {}).get("wikibase_item"),
                        zhwiki=(p.get("langlinks") or [{}])[0].get("title"))
    if i % 200 == 0: print("intros", i, file=sys.stderr)
# Wikidata facts.
PROPS = ["P31", "P106", "P166", "P1399", "P569", "P570", "P2632", "P39", "P27", "P509", "P1196", "P172", "P140"]
want = [p for p in pages.values() if p.get("qid")]
refs = set()
for i in range(0, len(want), 50):
    chunk = want[i:i + 50]
    d = call(WD, {"action": "wbgetentities", "ids": "|".join(p["qid"] for p in chunk), "props": "labels|aliases|claims",
                  "languages": "en|zh|zh-hans|zh-hant|zh-cn|zh-tw|zh-hk"})
    for p in chunk:
        e = d.get("entities", {}).get(p["qid"], {})
        lab = {k: v["value"] for k, v in e.get("labels", {}).items()}
        al = {k: [a["value"] for a in v] for k, v in e.get("aliases", {}).items()}
        cl = {}
        for prop in PROPS:
            vals = []
            for c in e.get("claims", {}).get(prop, []):
                dv = c.get("mainsnak", {}).get("datavalue", {})
                v = dv.get("value")
                if isinstance(v, dict) and "id" in v: vals.append(v["id"]); refs.add(v["id"])
                elif isinstance(v, dict) and "time" in v: vals.append(v["time"][1:11])
            if vals: cl[prop] = vals
        p.update(labels=lab, aliases=al, claims=cl)
    print("wikidata", i, file=sys.stderr)
names = {}
refs = sorted(refs)
for i in range(0, len(refs), 50):
    d = call(WD, {"action": "wbgetentities", "ids": "|".join(refs[i:i + 50]), "props": "labels", "languages": "en"})
    for k, e in d.get("entities", {}).items(): names[k] = e.get("labels", {}).get("en", {}).get("value")
for p in pages.values(): p["groups"] = sorted(p["groups"])
json.dump({"people": list(pages.values()), "names": names, "fetched": time.strftime("%Y-%m-%d")}, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "people.json"), "w"), ensure_ascii=False)
print("done", len(pages), "pages,", len(want), "with wikidata,", len(names), "labels", file=sys.stderr)
