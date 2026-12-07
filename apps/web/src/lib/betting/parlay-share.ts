// Sharing several parlays at once (owner, Dec 7, 2026; docs/superpowers/specs/
// 2026-12-07-parlays-share-design.md): the message that rides with the picture,
// and the pick cap. Pure: no I/O. Nothing here carries money or the record:
// the friend gets the legs, the multiple, and each ticket's Kalshi combo link.

import { TIER_NAME, legGame, legWords, multText, stage, type GameLive, type ParlayGame, type ParlayTicket } from "./parlays";

/** At most 20 tickets a share: Kalshi links are capped at 20 in any 10 minutes (db/104). */
export const SHARE_MAX = 20;

/** Pick or unpick a ticket; past the cap, nothing changes. */
export function togglePick(picked: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(picked);
  if (next.has(id)) next.delete(id);
  else if (next.size < SHARE_MAX) next.add(id);
  return next;
}

/** Only a ticket that fits as one Kalshi combo and has not started asks for a link: the "Get Kalshi
 *  link" button's own rule (parlay-details.tsx), so a share never signs a request the button would not. */
export function wantsLink(t: ParlayTicket, now: number): boolean {
  return t.combo === "fits" && stage(t, now) === "pre";
}

/** The bar once the picture is made: how many asked-for links didn't come back. */
export function readyText(asked: number, got: number): string {
  return got >= asked ? "Ready to send." : `Ready. ${asked - got} of ${asked} Kalshi links didn't come back.`;
}

/** The bar after Send; null when the sheet was closed without sending (stay ready to send again). */
export function sendStatus(outcome: "shared" | "cancelled" | "downloaded"): string | null {
  return outcome === "cancelled" ? null
    : outcome === "downloaded" ? "Picture downloaded, message copied."
    : "Sent. If the links didn't go, copy the message.";
}

const DAY_FMT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** "2026-12-07" as "Sun Dec 7". */
function dayWords(day: string): string {
  return DAY_FMT.format(new Date(`${day}T12:00:00Z`)).replaceAll(",", "");
}

/** The picture's and the message's first line: "Valemont parlays · Mon Dec 7". */
export function shareHeader(day: string): string {
  return `Valemont parlays · ${dayWords(day)}`;
}

/** The message: a header, then one block per ticket with its legs and its Kalshi link, or none. */
export function shareText(day: string, tickets: ParlayTicket[], games: Record<string, ParlayGame>,
                          links: Record<number, string | undefined>, live: Record<string, GameLive> = {}): string {
  const blocks = tickets.map((t, i) => {
    const where = t.scope === "cross_sport" ? "Cross-sport" : t.sport ?? "";
    const n = t.legs.length;
    const head = [`${i + 1}) ${TIER_NAME[t.tier]}`, where, `${n} leg${n === 1 ? "" : "s"}`, multText(t)]
      .filter(Boolean).join(" · ");
    const legs = t.legs.map((l) => {
      const w = legWords(l, legGame(l, games, live));
      return `• ${w.title}${w.detail ? `: ${w.detail}` : ""}${w.game ? ` (${w.game})` : ""}`;
    });
    const link = links[t.id]
      ?? (t.combo === "fits" ? "No Kalshi link this time: add the legs by hand" : "Not one Kalshi combo: add the legs by hand");
    return [head, ...legs, link].join("\n");
  });
  return [`Valemont parlays · ${dayWords(day)}`, ...blocks].join("\n\n");
}

/** Where a picture's time went, in milliseconds (Dec 7: "still taking a while" on the phone; a diagnostic). */
export type PictureTiming = {
  total: number;
  /** Loading the cards' photos and logos before the capture. */
  photos: number;
  /** modern-screenshot's own steps (wait, clone, fonts, embed, draw, blob). */
  steps: Record<string, number>;
  /** Photos that never loaded. */
  failed: number;
};

const secs = (ms: number) => (Math.round(ms / 100) / 10).toFixed(1);

/** "Picture 9.4 s: photos 7.1 · embed 1.5 · draw 0.4 · 1 photo failed": steps slowest first, any under 0.05 s left out. */
export function timingText(t: PictureTiming): string {
  const parts = [`photos ${secs(t.photos)}`];
  for (const [name, ms] of Object.entries(t.steps).sort((a, b) => b[1] - a[1])) {
    if (Math.round(ms / 100) > 0) parts.push(`${name} ${secs(ms)}`);
  }
  if (t.failed) parts.push(`${t.failed} photo${t.failed === 1 ? "" : "s"} failed`);
  return `Picture ${secs(t.total)} s: ${parts.join(" · ")}`;
}
