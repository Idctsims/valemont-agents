"use client";

import { CaretRight, Check } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { SYSTEM_PAGES } from "@/lib/nav";
import { BAR_SIZE, TRAYS, pageAt, type TrayPage } from "@/lib/trays";

/**
 * Every page, by its picture, sorted into trays (the approved mock, owner,
 * Dec 29). It covers the page and leaves the bar in place. "Change my bar"
 * turns the same pictures into a picker for the bar's three pages.
 */
export function MorePage({
  id,
  pathname,
  bar,
  onBar,
  onClose,
  children,
}: {
  id: string;
  pathname: string;
  bar: string[];
  onBar: (next: string[]) => void;
  onClose: () => void;
  /** The theme switch and log out, which live under Settings here. */
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [picks, setPicks] = useState<string[] | null>(null);
  const [settings, setSettings] = useState(false);
  const editing = picks !== null;
  const here = pageAt(pathname);

  // onClose is a fresh function each render; read it through a ref so the
  // effect below runs once per opening.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    // The page behind must not scroll while this is up (owner, Nov 20).
    const prior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prior;
    };
  }, []);

  function done() {
    if (picks && picks.length === BAR_SIZE) {
      onBar(picks);
      setPicks(null);
    }
  }

  const toggle = (p: TrayPage) =>
    setPicks((now) => {
      const cur = now ?? bar;
      if (cur.includes(p.id)) return cur.filter((x) => x !== p.id);
      return cur.length < BAR_SIZE ? [...cur, p.id] : cur;
    });

  return (
    <div
      ref={panel}
      id={id}
      role="dialog"
      aria-modal="true"
      aria-label="All pages"
      tabIndex={-1}
      data-testid="more-sheet"
      className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-surface-2 px-3.5 pt-safe pb-tabbar outline-none lg:hidden"
    >
      <div className="mx-auto max-w-xl pt-4">
        <div className="mx-1.5 mb-3 flex items-center justify-between gap-4">
          <h2 className="font-display text-3xl text-text">{editing ? `Pick ${BAR_SIZE} for your bar` : "Everything"}</h2>
          <button
            type="button"
            disabled={editing && picks.length !== BAR_SIZE}
            onClick={() => (editing ? done() : setPicks(bar))}
            className="tap shrink-0 text-sm font-semibold text-accent-ink disabled:text-text-muted"
          >
            {editing ? "Done" : "Change my bar"}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {TRAYS.map((t) => {
            const half = t.pages.length < 3;
            return (
              <section
                key={t.name}
                aria-label={t.name}
                className={`rounded-inner bg-surface px-2 pt-3 pb-2.5 ${half ? "" : "col-span-2"}`}
              >
                <h3 className="mb-2 ml-2 text-tab text-text-muted">{t.name}</h3>
                <ul className={`grid gap-y-2.5 ${half ? "grid-cols-2" : "grid-cols-4"}`}>
                  {t.pages.map((p) => {
                    const active = here?.id === p.id;
                    if (!editing) {
                      return (
                        <li key={p.id}>
                          <Link
                            href={p.href}
                            onClick={onClose}
                            aria-current={active ? "page" : undefined}
                            className={`${tile} ${active ? "font-semibold" : ""}`}
                          >
                            <Picture page={p} ring={active} />
                            {p.name}
                          </Link>
                        </li>
                      );
                    }
                    const on = picks.includes(p.id);
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => toggle(p)}
                          disabled={p.id === "wags"}
                          aria-pressed={p.id === "wags" ? undefined : on}
                          className={`${tile} disabled:opacity-40`}
                        >
                          <Picture page={p} />
                          {p.id !== "wags" && (
                            <span
                              aria-hidden
                              className={`absolute -top-1 left-1/2 ml-4 flex size-6 items-center justify-center rounded-pill border-2 ${
                                on ? "border-surface bg-accent text-on-accent" : "border-text-muted bg-surface"
                              }`}
                            >
                              {on && <Check size={12} weight="bold" />}
                            </span>
                          )}
                          {p.name}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>

        {!editing && (
          <div className="mt-2.5 rounded-inner bg-surface">
            <button
              type="button"
              aria-expanded={settings}
              onClick={() => setSettings((s) => !s)}
              className="flex min-h-14 w-full items-center gap-2.5 px-4 text-sm text-text"
            >
              Settings
              <span className="ml-auto text-text-muted">Sources, health, phone</span>
              <CaretRight size={16} aria-hidden className={`text-text-muted transition-transform ${settings ? "rotate-90" : ""}`} />
            </button>
            {settings && (
              <div className="px-2 pb-2">
                <ul>
                  {SYSTEM_PAGES.map((p) => (
                    <li key={p.href}>
                      <Link href={p.href} onClick={onClose} className="tap flex items-center rounded-inner px-2 text-sm text-text hover:bg-surface-2">
                        {p.label}
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between border-t border-border pt-1">{children}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const tile = "relative flex w-full flex-col items-center gap-1.5 text-xs whitespace-nowrap text-text";

function Picture({ page, ring = false }: { page: TrayPage; ring?: boolean }) {
  return (
    // A drawing from public/, already the size it is shown at.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={page.art} alt="" className={`size-tile rounded-inner ${ring ? "outline-3 outline-offset-2 outline-accent" : ""}`} />
  );
}
