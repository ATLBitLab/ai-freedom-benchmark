// Client-side fuzzy match over the model registry (names + aliases). Pure.

export interface SearchEntry {
  id: string;
  /** Display name in the current UI locale. */
  name: string;
  /** Every name and alias, any locale. */
  terms: string[];
  origin: string;
  status: "tested" | "base-tested" | "untested";
}

export const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[\s\-_./:()（）]+/g, "");

/** Score one query against one term; 0 means no match. */
export function scoreTerm(q: string, term: string): number {
  const t = norm(term);
  if (!q || !t) return 0;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - (t.length - q.length);
  const i = t.indexOf(q);
  if (i >= 0) return 600 - i - (t.length - q.length) / 10;
  // Subsequence match with a gap penalty: "dsv3" matches "deepseekv3".
  let ti = 0;
  let gaps = 0;
  let last = -1;
  for (const ch of q) {
    const at = t.indexOf(ch, ti);
    if (at < 0) return 0;
    if (last >= 0) gaps += at - last - 1;
    last = at;
    ti = at + 1;
  }
  return Math.max(1, 300 - gaps * 10 - (t.length - q.length));
}

export function search(entries: SearchEntry[], query: string, limit = 8): SearchEntry[] {
  const q = norm(query);
  if (!q) return [];
  return entries
    .map((e) => ({ e, s: Math.max(...e.terms.map((term) => scoreTerm(q, term))) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.e.name.localeCompare(b.e.name))
    .slice(0, limit)
    .map((x) => x.e);
}
