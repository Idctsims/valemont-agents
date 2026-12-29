"use client";

import { CaretLeft, MagnifyingGlass, UserCircle, X } from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { IDEAS } from "@/lib/screening/moods";
import type { Shelf } from "@/lib/screening/types";
import type { Anchor } from "@/lib/screening/vibe";
import { tmdbImage } from "@/lib/tmdb/services";

import { PosterLink } from "./poster";

// One box for both searches (owner, Dec 29). Typing finds titles and people by
// name (/api/screening/anchors). The last row hands the words to Wags instead
// (/api/screening/vibe, docs/screening.md §8), for a feeling rather than a
// name; so do a person, a recent search, a ready-made mood and a title page's
// "more like this".

const DEBOUNCE_MS = 250;

type Hit =
  | { type: "title"; tmdbId: number; kind: "movie" | "tv"; name: string; year: number | null; posterPath: string | null }
  | { type: "person"; tmdbId: number; name: string; dept: string | null; knownFor: string[]; profilePath: string | null };
export type VibeResultCard = {
  tmdbId: number; kind: "movie" | "tv"; name: string; year: number | null; posterPath: string | null; reason: string;
  services: string[]; shelf: Shelf | null; seen: boolean; reaction: string | null;
};
export type RecentVibe = { key: string; label: string; anchor: Anchor };
type Found = { q: string; state: "done" | "error"; hits: Hit[]; error?: string };

export function Find({ recent, initial }: { recent: RecentVibe[]; initial: Anchor | null }) {
  const [q, setQ] = useState(initial?.label ?? "");
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState<Anchor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ anchor: Anchor; label: string; cached: boolean; cards: VibeResultCard[] } | null>(null);
  const ran = useRef(false);
  const asked = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const text = q.trim();
  // Asking Wags puts the names away; typing again brings them back.
  const asking = busy || error || result;

  const run = useCallback(async (anchor: Anchor) => {
    const n = ++asked.current;
    setBusy(anchor); setError(null); setResult(null);
    let next: { error: string } | { ok: { label: string; cached: boolean; cards: VibeResultCard[] } };
    try {
      const res = await fetch("/api/screening/vibe", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ anchor }),
      });
      next = res.ok ? { ok: await res.json() } : { error: (await res.text()) || "That didn't work. Try again." };
    } catch {
      next = { error: "That didn't reach the server. Check the connection and try again." };
    }
    if (n !== asked.current) return; // They typed something else since.
    if ("ok" in next) setResult({ anchor, ...next.ok });
    else setError(next.error);
    setBusy(null);
  }, []);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the page arrived with a search to run once
    if (initial) void run(initial);
    else input.current?.focus();
  }, [initial, run]);

  useEffect(() => {
    if (text.length < 2 || asking) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/screening/anchors?q=${encodeURIComponent(text)}`, { signal: ctl.signal });
        const body = (await res.json()) as { results?: Hit[]; error?: string };
        setFound(res.ok ? { q: text, state: "done", hits: body.results ?? [] } : { q: text, state: "error", hits: [], error: body.error });
      } catch (e) {
        if ((e as Error).name !== "AbortError") setFound({ q: text, state: "error", hits: [] });
      }
    }, DEBOUNCE_MS);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [text, asking]);

  const type = (value: string) => {
    asked.current++;
    setQ(value); setBusy(null); setError(null); setResult(null);
  };
  const ask = (anchor: Anchor, shown = anchor.label) => { setQ(shown); void run(anchor); };
  const askWords = () => { if (text.length >= 2) void run({ kind: "text", label: text }); };
  const state = asking || text.length < 2 ? "idle" : found?.q === text ? found.state : "loading";

  return (
    <div className="scr-find">
      <form role="search" className="scr-find-top" onSubmit={(e) => { e.preventDefault(); askWords(); }}>
        <Link href="/screening" aria-label="Back to the Screening Room" className="scr-round"><CaretLeft size={22} weight="bold" aria-hidden /></Link>
        <div className="scr-box">
          <input ref={input} type="text" inputMode="search" value={q} onChange={(e) => type(e.target.value)} data-testid="screening-search-input"
                 aria-label="A title, a person, or a mood" placeholder="A title, a person, or a mood" autoComplete="off" autoCorrect="off"
                 spellCheck={false} enterKeyHint="search" maxLength={120} />
          {q ? <button type="button" aria-label="Clear" onClick={() => { type(""); input.current?.focus(); }}><X size={18} aria-hidden /></button>
            : <button type="submit" aria-label="Search"><MagnifyingGlass size={20} aria-hidden /></button>}
        </div>
      </form>

      <div className="scr-out" aria-live="polite" aria-busy={state === "loading" || !!busy} data-testid="screening-search-state" data-state={state}>
        {busy ? (
          <div data-testid="vibe-busy">
            <p className="mb-4 font-semibold">Finding {anchorWords(busy)}</p>
            <div aria-hidden className="scr-grid">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} className="scr-ghost" />)}</div>
          </div>
        ) : error ? (
          <p role="alert" data-testid="vibe-error">{error} <button type="button" className="underline" onClick={askWords}>Try again</button></p>
        ) : result ? (
          <div data-testid="vibe-results" data-cached={result.cached ? "true" : "false"}>
            <h2>{cap(anchorWords(result.anchor))}</h2>
            <ul className="scr-grid">{result.cards.map((c) => <VibeCard key={`${c.kind}:${c.tmdbId}`} c={c} />)}</ul>
          </div>
        ) : text.length < 2 ? (
          <>
            {recent.length > 0 && (
              <>
                <h2>Lately</h2>
                <div data-testid="vibe-recent" className="scr-chips">
                  {recent.map((r) => <button key={r.key} type="button" onClick={() => ask(r.anchor, r.label)}>{r.label}</button>)}
                </div>
              </>
            )}
            <h2>Moods</h2>
            <div className="scr-chips">
              {IDEAS.map((m) => <button key={m} type="button" onClick={() => ask({ kind: "text", label: m })}>{m}</button>)}
            </div>
          </>
        ) : (
          <>
            {state === "error" && <p role="alert" className="scr-none">{found?.error ?? "Couldn’t search by name. Check the connection."}</p>}
            {state === "done" && !found?.hits.length && <p className="scr-none">Nothing by that name.</p>}
            {!!found?.hits.length && (
              <ul data-testid="screening-search-results" className="scr-hits">
                {found.hits.map((h) => (
                  <li key={`${h.type}:${h.type === "title" ? h.kind : "p"}:${h.tmdbId}`} data-testid="screening-search-result"
                      data-type={h.type} data-kind={h.type === "title" ? h.kind : undefined}>
                    {h.type === "title" ? (
                      <Link href={`/screening/title/${h.kind}/${h.tmdbId}`}>
                        <Pic src={tmdbImage(h.posterPath, "w185")} />
                        <span><b>{h.name}</b>{[h.year, h.kind === "tv" ? "series" : "film"].filter(Boolean).join(", ")}</span>
                      </Link>
                    ) : (
                      <button type="button" onClick={() => ask({ kind: "person", id: h.tmdbId, label: h.name, dept: h.dept })}>
                        {h.profilePath ? <Pic src={tmdbImage(h.profilePath, "w185")} /> : <UserCircle aria-hidden />}
                        <span><b>{h.name}</b>Movies and shows like theirs</span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <button type="button" data-testid="ask-wags-vibe" className="scr-wags" onClick={askWords}>
              <WagsFace />
              <span><b>Find things that feel like “{text}”</b>Wags picks 15 for you</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
function anchorWords(a: Anchor): string {
  if (a.kind === "text") return `things that feel like “${a.label}”`;
  return a.kind === "person" ? `movies and shows like ${a.label}’s` : `more like ${a.label.replace(/\s\(\d{4}\)$/, "")}`;
}

function Pic({ src }: { src: string | null }) {
  return src ? <Image src={src} alt="" width={185} height={278} unoptimized /> : <i aria-hidden />;
}

function WagsFace() {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/icons/pages/wags.svg" alt="" />;
}

function VibeCard({ c }: { c: VibeResultCard }) {
  const mark = c.reaction === "love" ? "Loved" : c.seen || c.shelf === "finished" ? "Seen" : null;
  return (
    <li data-testid="vibe-card" data-tmdb={`${c.kind}:${c.tmdbId}`}>
      <PosterLink kind={c.kind} tmdbId={c.tmdbId} name={c.name} posterPath={c.posterPath} service={c.services[0]} tag={mark} />
      <p data-testid="vibe-reason" className="scr-under line-clamp-3 text-text-muted">{c.reason}</p>
    </li>
  );
}
