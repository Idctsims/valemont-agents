"use client";

import { CaretDown, Check } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

// What the Rack shows (owner, Dec 2 and 29): yours, wants or put away, and the
// shop, in one small menu. Each option is a link, so a filter survives a
// reload; the menu closes on a pick, a tap outside or Escape.

export type ShowOption = { name: string; href: string; on: boolean; count?: number };

export function ShopMenu({ label, shows, shops }: { label: string; shows: ShowOption[]; shops: ShowOption[] }) {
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

  const list = (options: ShowOption[], testId: string) => (
    <ul>
      {options.map((o) => (
        <li key={o.name}>
          <Link href={o.href} onClick={() => setOpen(false)} aria-current={o.on ? "true" : undefined} data-testid={testId}>
            {o.on ? <Check aria-hidden size={16} weight="bold" /> : <span />}{o.name}{o.count !== undefined && <small>{o.count}</small>}
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <div ref={root} className="show-menu">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id} data-testid="rack-shop">
        <span className="sr-only">Showing </span>{label}<CaretDown aria-hidden size={14} weight="bold" />
      </button>
      {open && (
        <div id={id} data-testid="rack-shop-menu">
          {list(shows, "rack-show-option")}
          {shops.length > 0 && list(shops, "rack-shop-option")}
        </div>
      )}
    </div>
  );
}
