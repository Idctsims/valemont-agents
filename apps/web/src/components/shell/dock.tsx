"use client";

import {
  Buildings,
  CoatHanger,
  Coffee,
  Coins,
  Cpu,
  FilmSlate,
  Football,
  House,
  Newspaper,
  Quotes,
  Sailboat,
  SquaresFour,
  Ticket,
  Trophy,
  type IconProps,
} from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useRef, useState } from "react";

import { useWags } from "@/components/wags/wags-provider";
import { BAR_COOKIE, TRAY_PAGES, pageAt } from "@/lib/trays";
import { isActive } from "@/lib/nav";

import { MorePage } from "./more-page";

// The phone's bar (the approved mock, owner, Dec 29): a dark pill under the
// thumb. The page you are on is lit with its name; Wags looks over the middle
// and opens his sheet on top of any page; the last button is every page.
// The three pages are the owner's pick (More, "Change my bar").

const ICONS: Record<string, React.ComponentType<IconProps>> = {
  home: House,
  goals: Buildings,
  brief: Coffee,
  vent: Sailboat,
  cap: Coins,
  news: Newspaper,
  tech: Cpu,
  game: Football,
  sport: Trophy,
  bet: Ticket,
  scr: FilmSlate,
  ars: Quotes,
  look: CoatHanger,
};

const slot = "flex h-12.5 min-w-0 items-center justify-center gap-2 rounded-pill transition-colors";
const lit = `${slot} bar-lit bg-bar-on text-bar-on-ink`;
const dim = `${slot} flex-1 text-bar-ink`;

export function Dock({ bar: first, children }: { bar: string[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const [bar, setBar] = useState(first);
  const [open, setOpen] = useState(false);
  const sheetId = useId();
  const moreButton = useRef<HTMLButtonElement>(null);

  // The page just tapped, lit at once rather than when it arrives.
  const [going, setGoing] = useState<string | null>(null);

  // Close on navigation.
  const [seen, setSeen] = useState(pathname);
  if (seen !== pathname) {
    setSeen(pathname);
    setOpen(false);
    setGoing(null);
  }

  const wags = useWags();
  const here = pageAt(going ?? pathname);
  const onWags = here?.id === "wags";
  const onBar = here !== null && bar.includes(here.id);

  function save(next: string[]) {
    setBar(next);
    document.cookie = `${BAR_COOKIE}=${next.join(".")}; path=/; max-age=31536000; samesite=lax`;
  }

  const tab = (id: string) => {
    const p = TRAY_PAGES.find((x) => x.id === id)!;
    const Icon = ICONS[id];
    const active = !open && here?.id === id;
    return (
      <li key={id} className={active ? "bar-grow flex" : "flex flex-1"}>
        <Link
          href={p.href}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            setOpen(false);
            if (!isActive(pathname, p.href)) setGoing(p.href);
          }}
          aria-label={p.name}
          aria-current={isActive(pathname, p.href) ? "page" : undefined}
          className={active ? lit : dim}
        >
          <Icon size={25} weight="fill" aria-hidden className="shrink-0" />
          {active && <span className="truncate text-sm font-medium">{p.name}</span>}
        </Link>
      </li>
    );
  };

  const moreLit = open || (!onBar && !onWags);

  return (
    <>
      {open && (
        <MorePage
          id={sheetId}
          pathname={pathname}
          bar={bar}
          onBar={save}
          onClose={() => {
            setOpen(false);
            moreButton.current?.focus();
          }}
        >
          {children}
        </MorePage>
      )}
      <div className="bar-fade pointer-events-none fixed inset-x-0 bottom-0 z-40 lg:hidden">
        <nav aria-label="Dock" className="bar-place pointer-events-auto absolute mx-auto max-w-xl">
          <ul className="bar-pill flex items-center gap-0.5 rounded-pill bg-bar px-2 text-bar-ink">
            {bar.slice(0, 2).map(tab)}
            <li className="bar-wags relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  wags.open();
                }}
                aria-label="Wags"
                aria-expanded={wags.isOpen}
                data-testid="dock-wags"
                className={`bar-head absolute bottom-0 left-0 overflow-hidden ${onWags || wags.isOpen ? "bar-head-on" : ""}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/pages/wags-head.svg" alt="" className="bar-face absolute bottom-0" />
              </button>
            </li>
            {bar.slice(2).map(tab)}
            <li className={moreLit ? "bar-grow flex" : "flex flex-1"}>
              <button
                ref={moreButton}
                type="button"
                aria-label="More"
                aria-expanded={open}
                aria-controls={sheetId}
                onClick={() => setOpen((o) => !o)}
                className={moreLit ? lit : dim}
              >
                <SquaresFour size={25} weight="fill" aria-hidden className="shrink-0" />
                {moreLit && <span className="truncate text-sm font-medium">{open ? "More" : (here?.name ?? "More")}</span>}
              </button>
            </li>
          </ul>
        </nav>
      </div>
    </>
  );
}
