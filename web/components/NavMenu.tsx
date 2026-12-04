"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** The masthead nav. Phones get a menu button that opens the links as a full-width list;
 *  wider screens show the links inline and hide the button (CSS, .navmenu). */
export function NavMenu({ label, menuLabel, children }: { label: string; menuLabel: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button
        type="button"
        className="navmenu-toggle"
        aria-expanded={open}
        aria-controls="site-nav"
        aria-label={menuLabel}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="navmenu-bars" aria-hidden="true" />
      </button>
      <nav id="site-nav" aria-label={label} className={open ? "open" : undefined}>
        {children}
      </nav>
    </>
  );
}
