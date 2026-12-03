"use client";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { search, type SearchEntry } from "@/lib/search";
import { interpolate } from "@/lib/i18n";

export interface SearchStrings {
  label: string;
  placeholder: string;
  submit: string;
  noMatch: string;
  results: string;
  status: Record<SearchEntry["status"], string>;
  origin: Record<string, string>;
}

export function Search({ entries, locale, s }: { entries: SearchEntry[]; locale: string; s: SearchStrings }) {
  const router = useRouter();
  const id = useId();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const hits = useMemo(() => search(entries, q), [entries, q]);
  const name = q.trim();
  // Last row is always "request it", so a miss still has somewhere to go.
  const rows = name ? [...hits.map((h) => ({ kind: "model" as const, h })), { kind: "request" as const }] : [];
  const href = (i: number) => {
    const r = rows[i];
    if (!r) return null;
    return r.kind === "model"
      ? `/${locale}/model/${r.h.id}/`
      : `/${locale}/request/?name=${encodeURIComponent(name)}`;
  };
  const go = (i: number) => {
    const h = href(i);
    if (h) router.push(h);
  };

  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        go(open ? active : 0);
      }}
    >
      <label htmlFor={`${id}-q`} className="visually-hidden">
        {s.label}
      </label>
      <input
        id={`${id}-q`}
        type="search"
        role="combobox"
        aria-expanded={open && rows.length > 0}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && rows.length ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={s.placeholder}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, rows.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Escape") setOpen(false);
        }}
      />
      <button type="submit">{s.submit}</button>
      <p className="visually-hidden" aria-live="polite">
        {name ? interpolate(s.results, { n: hits.length }) : ""}
      </p>
      {open && rows.length > 0 && (
        <ul id={`${id}-list`} role="listbox" className="search-list" aria-label={s.label}>
          {rows.map((r, i) => (
            <li
              key={r.kind === "model" ? r.h.id : "request"}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                go(i);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {r.kind === "model" ? (
                <>
                  <span className="opt-name">{r.h.name}</span>
                  <span className="opt-meta">
                    <span className={`origin-dot origin-${r.h.origin}`} aria-hidden="true" />
                    {s.origin[r.h.origin] ?? r.h.origin} · {s.status[r.h.status]}
                  </span>
                </>
              ) : (
                <span className="opt-request">{interpolate(s.noMatch, { name })}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
