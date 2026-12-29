"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { TRAYS, pageAt } from "@/lib/trays";

/** Desktop navigation: the same pictures and trays as the phone's More page. */
export function RailNav() {
  const here = pageAt(usePathname());

  return (
    <nav aria-label="Pages" className="flex flex-col gap-3">
      {TRAYS.map((t) => (
        <div key={t.name}>
          <h2 className="mb-0.5 px-2 text-tab text-text-muted">{t.name}</h2>
          <ul>
            {t.pages.map((p) => {
              const active = here?.id === p.id;
              return (
                <li key={p.id}>
                  <Link
                    href={p.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex h-9 items-center gap-3 rounded-tile px-2 text-sm text-text transition-colors ${
                      active ? "bg-pick font-semibold" : "hover:bg-surface-2"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.art} alt="" className="size-7 rounded-tile" />
                    {p.name}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
