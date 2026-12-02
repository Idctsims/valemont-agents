"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

// The Rack's shop filter (owner, Dec 2): a dropdown of shop names ("dxl",
// "depop"), not a row of links. Each option is still a link (?shop=), so the
// filter survives a reload; the menu closes on a pick, a tap outside or Escape.

export type ShopOption = { name: string; href: string; count: number };

export function ShopMenu({ current, every, options }: { current: string | null; every: string; options: ShopOption[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const row = (label: string, href: string, on: boolean, count?: number) => (
    <li key={href}>
      <Link href={href} onClick={() => setOpen(false)} aria-current={on ? "true" : undefined} data-testid="rack-shop-option"
            className={`tap flex items-center justify-between gap-6 rounded-tile px-3 text-sm transition-colors ${
              on ? "bg-surface-2 text-text" : "text-text-muted hover:bg-surface-2 hover:text-text"}`}>
        <span className="flex items-center gap-2">
          <span aria-hidden className={`size-1.5 rounded-pill ${on ? "bg-accent" : "bg-transparent"}`} />
          {label}
        </span>
        {count !== undefined && <span className="font-mono text-xs tabular-nums text-text-muted">{count}</span>}
      </Link>
    </li>
  );

  return (
    <div ref={root} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id} data-testid="rack-shop"
              className={`tap inline-flex items-center gap-2 rounded-pill border px-4 text-sm transition-colors ${
                current ? "border-accent text-text" : "border-border text-text-muted hover:text-text"} bg-bg`}>
        <span className="text-text-muted">Shop</span>
        <span className="text-text">{current ?? "All"}</span>
        <svg aria-hidden viewBox="0 0 12 12" className={`size-3 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul id={id} data-testid="rack-shop-menu"
            className="absolute right-0 z-20 mt-2 max-h-80 min-w-56 overflow-y-auto rounded-inner border border-border bg-bg p-1.5">
          {row("All shops", every, !current)}
          {options.map((o) => row(o.name, o.href, current === o.name, o.count))}
        </ul>
      )}
    </div>
  );
}
