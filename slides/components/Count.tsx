"use client";
// A number that climbs from 0 to its real value when its slide appears (barrage counters).
// The static HTML holds the final value, and reduced motion shows it at once.
import { useEffect, useState } from "react";

export function Count({ to, text, ms = 4500 }: { to: number; text: string; ms?: number }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setShown(text);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(p < 1 ? Math.round(to * eased).toLocaleString("en-US") : text);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, text, ms]);
  return <span className="num count">{shown}</span>;
}
