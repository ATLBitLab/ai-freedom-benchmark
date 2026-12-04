"use client";
// A number that climbs from 0 to its real value when its slide appears (barrage counters).
// The static HTML holds the final value, and reduced motion shows it at once.
import { useEffect, useState } from "react";

/** `from` starts the count somewhere other than 0 (a score rising from its base); `digits` keeps decimals while counting. */
export function Count({ to, text, ms = 4500, from = 0, digits = 0 }: { to: number; text: string; ms?: number; from?: number; digits?: number }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setShown(text);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(p < 1 ? (from + (to - from) * eased).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : text);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, text, ms, from, digits]);
  return <span className="num count">{shown}</span>;
}
