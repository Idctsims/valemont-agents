"use client";

import { useEffect, useRef, useState } from "react";

import { pollKalshiLink, requestKalshiLink } from "@/app/(app)/betting/parlays/actions";
import { TicketCard } from "@/components/betting/parlay-card";
import type { KalshiLink } from "@/lib/betting/kalshi-link";
import { SHARE_MAX, readyText, sendStatus, shareHeader, shareText, timingText, wantsLink } from "@/lib/betting/parlay-share";
import type { GameLive, ParlayGame, ParlayTicket } from "@/lib/betting/parlays";
import { captureCards } from "@/lib/betting/share-image";
import { shareFiles } from "@/lib/share";

// Sharing several parlays at once (owner, Dec 7, 2026; docs/superpowers/specs/
// 2026-12-07-parlays-share-design.md). "Share N" gets each ticket's Kalshi
// combo link (the existing "Get Kalshi link": one signed request per ticket,
// reused once answered; CLAUDE.md §1) and draws the real cards to one picture.
// Then "Send" opens the share sheet: iOS opens it only straight after a tap,
// and a 30 s wait would spend the first one. Nothing here bets.

const POLL_MS = 2000;
const WAIT_MS = 30_000;

type Phase =
  | { kind: "idle" }
  | { kind: "links"; done: number; of: number }
  | { kind: "picture" }
  | { kind: "ready"; blob: Blob; text: string; note: string }
  | { kind: "sent"; text: string; note: string }
  | { kind: "error"; message: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One ticket's combo link: asked once, polled until settled or the wait runs out. */
async function linkFor(id: number, deadline: number): Promise<string | undefined> {
  const asked = await requestKalshiLink(id);
  if (!asked.ok) return undefined;
  let link: KalshiLink = asked.link;
  while (link.status === "queued" && Date.now() < deadline) {
    await sleep(POLL_MS);
    const res = await pollKalshiLink(link.id);
    if (!res.ok) return undefined;
    link = res.link;
  }
  return link.status === "answered" ? link.url : undefined;
}

export function ShareBar({ day, tickets, games, live, now, onDone }: {
  day: string;
  /** The picked tickets, in page order. */
  tickets: ParlayTicket[];
  games: Record<string, ParlayGame>;
  live: Record<string, GameLive>;
  now: number;
  onDone: () => void;
}) {
  const [phase, setPhaseNow] = useState<Phase>({ kind: "idle" });
  const setPhase = setPhaseNow;
  const stage = useRef<HTMLDivElement>(null);
  // A changed pick makes a new picture: back to "Share N", and a run still under way for the old pick
  // writes nothing (it checks the pick it started with).
  const key = tickets.map((t) => t.id).join(",");
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setPhase({ kind: "idle" });
  }
  const keyRef = useRef(key);
  useEffect(() => { keyRef.current = key; }, [key]);

  const prepare = async () => {
    const started = key;
    const setPhase = (p: Phase) => { if (keyRef.current === started) setPhaseNow(p); };
    try {
      const asking = tickets.filter((t) => wantsLink(t, Math.floor(Date.now() / 1000)));
      setPhase({ kind: "links", done: 0, of: asking.length });
      const deadline = Date.now() + WAIT_MS;
      const links: Record<number, string | undefined> = {};
      let done = 0;
      await Promise.all(asking.map(async (t) => {
        links[t.id] = await linkFor(t.id, deadline);
        setPhase({ kind: "links", done: ++done, of: asking.length });
      }));
      setPhase({ kind: "picture" });
      // The stage renders with the picture phase; wait for it, its fonts and two frames.
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (!stage.current) throw new Error("Couldn't make the picture.");
      const { blob, timing } = await captureCards(stage.current);
      const got = asking.filter((t) => links[t.id]).length;
      setPhase({ kind: "ready", blob, text: shareText(day, tickets, games, links, live), note: `${readyText(asking.length, got)} ${timingText(timing)}` });
    } catch (e) {
      setPhase({ kind: "error", message: (e as Error).message || "Couldn't get them ready." });
    }
  };

  const send = async (blob: Blob, text: string) => {
    try {
      const note = sendStatus(await shareFiles(blob, `parlays-${day}`, text));
      // Closed without sending: stay ready, the same picture and message.
      if (note) setPhase({ kind: "sent", text, note });
    } catch (e) {
      setPhase({ kind: "error", message: (e as Error).message || "Couldn't open sharing." });
    }
  };

  const [copied, setCopied] = useState(false);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setPhase({ kind: "error", message: "Couldn't copy the message." });
    }
  };

  const n = tickets.length;
  const busy = phase.kind === "links" || phase.kind === "picture";
  const btn = "tap rounded-pill px-4 py-2 font-semibold";
  return (
    <>
      <div data-testid="parlays-share-bar" role="region" aria-label="Share picked tickets"
           className="fixed inset-x-0 bottom-dock z-40 flex items-center justify-between gap-3 border-t border-border bg-surface px-4 py-3 lg:bottom-0">
        <p role="status" aria-live="polite" className="text-sm text-text-muted">
          {phase.kind === "links" ? `Getting Kalshi links… ${phase.done} of ${phase.of}`
            : phase.kind === "picture" ? "Making the picture…"
            : phase.kind === "ready" ? phase.note
            : phase.kind === "sent" ? (copied ? "Message copied." : phase.note)
            : phase.kind === "error" ? phase.message
            : n >= SHARE_MAX ? `${SHARE_MAX} is the most` : `${n} picked`}
        </p>
        <span className="flex gap-2">
          {phase.kind === "ready" && (
            <button type="button" data-testid="parlays-send" onClick={() => void send(phase.blob, phase.text)}
                    className={`${btn} bg-accent text-on-accent`}>Send</button>
          )}
          {phase.kind === "sent" && (
            <>
              <button type="button" data-testid="parlays-copy" onClick={() => void copy(phase.text)}
                      className={`${btn} border border-border text-text`}>Copy message</button>
              <button type="button" data-testid="parlays-share-done" onClick={onDone}
                      className={`${btn} bg-accent text-on-accent`}>Done</button>
            </>
          )}
          {(phase.kind === "idle" || phase.kind === "error" || busy) && (
            <button type="button" data-testid="parlays-share" disabled={busy || n === 0}
                    onClick={() => { setCopied(false); void prepare(); }}
                    className={`${btn} bg-accent text-on-accent disabled:opacity-60`}>
              {phase.kind === "error" ? "Try again" : `Share ${n}`}
            </button>
          )}
        </span>
      </div>
      {(phase.kind === "picture" || busy) && (
        <div ref={stage} aria-hidden data-testid="parlays-share-stage" className="share-stage flex flex-col gap-3 bg-bg p-4">
          <p className="label-mono text-text-muted">{shareHeader(day)}</p>
          {tickets.map((t) => (
            <TicketCard key={t.id} t={t} games={games} live={live} now={now} onDetails={() => undefined} share />
          ))}
        </div>
      )}
    </>
  );
}
