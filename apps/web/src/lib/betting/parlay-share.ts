// Sharing several parlays at once (owner, Dec 7, 2026; docs/superpowers/specs/
// 2026-12-07-parlays-share-design.md): the message that rides with the picture,
// and the pick cap. Pure: no I/O. Nothing here carries money or the record:
// the friend gets the legs, the multiple, and each ticket's Kalshi combo link.

import { TIER_NAME, legGame, legWords, multText, type GameLive, type ParlayGame, type ParlayTicket } from "./parlays";

/** At most 20 tickets a share: Kalshi links are capped at 20 in any 10 minutes (db/104). */
export const SHARE_MAX = 20;

/** Pick or unpick a ticket; past the cap, nothing changes. */
export function togglePick(picked: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(picked);
  if (next.has(id)) next.delete(id);
  else if (next.size < SHARE_MAX) next.add(id);
  return next;
}

/** Only a ticket that fits as one Kalshi combo asks for a link (the guard refuses the rest). */
export function wantsLink(t: ParlayTicket): boolean {
  return t.combo === "fits";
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
    const link = links[t.id] ?? "Not one Kalshi combo: add the legs by hand";
    return [head, ...legs, link].join("\n");
  });
  return [`Valemont parlays · ${dayWords(day)}`, ...blocks].join("\n\n");
}
