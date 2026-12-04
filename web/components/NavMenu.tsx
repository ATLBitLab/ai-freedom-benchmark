"use client";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/** The masthead nav. Phones get a menu button that opens the links as a full-width list;
 *  wider screens show the links inline and hide the button (CSS, .navmenu). */
export function NavMenu({ label, menuLabel, children }: { label: string; menuLabel: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const toggle = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      // Focus was inside the menu, which is about to hide: hand it back to the button.
      if (nav.current?.contains(document.activeElement)) toggle.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button
        ref={toggle}
        type="button"
        className="navmenu-toggle"
        aria-expanded={open}
        aria-controls="site-nav"
        aria-label={menuLabel}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="navmenu-bars" aria-hidden="true" />
      </button>
      <nav ref={nav} id="site-nav" aria-label={label} className={open ? "open" : undefined}>
        {children}
      </nav>
    </>
  );
}
