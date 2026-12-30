"use client";

import { CaretDown, X } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { pollParlays, pollSettled } from "@/app/(app)/betting/parlays/actions";
import { Seg } from "@/components/betting/bt-parts";
import { TicketDetails } from "@/components/betting/parlay-details";
import { ShareBar } from "@/components/betting/parlay-share";
import { TicketTile } from "@/components/betting/ticket-tile";
import {
  STATUS_FILTERS, STATUS_NAME, TIER_FILTERS, TIER_NAME, dayLabel, dayOption, emptySlots, filterCounts,
  matchesStatus, matchesTier, menuDays, requests, sortTickets, stage, withSettled,
  type GameLive, type ParlayDay, type ParlayDayEntry, type ParlayTicket, type StatusFilter, type TierFilter,
} from "@/lib/betting/parlays";
import { togglePick } from "@/lib/betting/parlay-share";

// The Parlays tab (docs/parlays_page.md §3; the approved mock, owner, Dec 29).
// One Chicago day of practice tickets as cards of faces: playing, later,
// finished. Day chips and a menu (db/092), tier and status filters with ticket
// counts (never a money total) kept in the URL, the empty slots behind one
// line, and a ticket opens in a sheet. The live count polls ESPN through the
// server every 30 s while a ticket's game is on. Nothing here bets.

const POLL_MS = 30_000;
const DAYS_SHOWN = 5;

/** The page's URL for a day and the filters (defaults left out). */
function parlaysHref(day: string, tier: TierFilter, status: StatusFilter): string {
  const q = new URLSearchParams({ day });
  if (tier !== "all") q.set("tier", tier);
  if (status !== "all") q.set("status", status);
  return `/betting/parlays?${q}`;
}

/** "Today", "Mon 28" */
function dayChip(d: string, today: string): string {
  if (d === today) return "Today";
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }) + ` ${Number(d.slice(8))}`;
}

/** The last few days as chips, and every day in a native menu (the iPhone's wheel). Without db/092
 *  (days null) only the days either side. */
function DayNav({ day, today, days, tier, status }: {
  day: ParlayDay; today: string; days: ParlayDayEntry[] | null; tier: TierFilter; status: StatusFilter;
}) {
  const router = useRouter();
  const all = days ? menuDays(days, day.day) : [];
  const near = days ? [...new Set([today, ...all.map((e) => e.d)])].slice(0, DAYS_SHOWN)
    : [day.next, day.day, day.prev].filter((d): d is string => !!d);
  const shown = near.includes(day.day) ? near : [day.day, ...near.slice(0, DAYS_SHOWN - 1)];
  return (
    <nav aria-label="Day" className="bt-chips">
      {shown.map((d) => (
        <Link key={d} href={parlaysHref(d, tier, status)} data-testid="parlays-day" data-day={d} aria-current={d === day.day ? "page" : undefined}
              aria-label={dayLabel(d, today)}>{dayChip(d, today)}</Link>
      ))}
      {days && (
        <label className="relative">
          All days <CaretDown size={14} aria-hidden />
          <select aria-label="Choose a day" data-testid="parlays-day-menu" value={day.day}
                  onChange={(e) => router.push(parlaysHref(e.target.value, tier, status))}
                  className="absolute inset-0 w-full cursor-pointer appearance-none text-base opacity-0">
            {all.map((e) => <option key={e.d} value={e.d}>{dayOption(e, today)}</option>)}
          </select>
        </label>
      )}
    </nav>
  );
}

/** A past day at a glance: how many hit and missed, a mark for each. Counts only, never money. */
function DaySummary({ tickets }: { tickets: ParlayTicket[] }) {
  const n = (f: (t: ParlayTicket) => boolean) => tickets.filter(f).length;
  const hit = n((t) => t.outcome === "hit"), part = n((t) => t.outcome === "partial"), miss = n((t) => t.outcome === "miss" || !!t.lost);
  const open = tickets.length - hit - part - miss;
  const marks = [...Array(hit).fill("hit"), ...Array(part).fill("part"), ...Array(miss).fill("miss"), ...Array(open).fill("open")] as string[];
  return (
    <div data-testid="parlays-summary" className="bt-dayline">
      <b>{hit} hit, {miss} missed{part ? `, ${part} partly hit` : ""}{open ? `, ${open} still open` : ""}</b>
      <span aria-hidden>{marks.map((r, i) => <i key={i} data-r={r} />)}</span>
    </div>
  );
}

/** "No open Safer ticket this day.", "No Mid ticket hit this day.", "No ticket missed this day." */
function noneText(tier: TierFilter, status: StatusFilter): string {
  const what = [status === "open" ? "open" : "", tier === "all" ? "" : TIER_NAME[tier], "ticket"].filter(Boolean).join(" ");
  const verb = status === "hit" ? " hit" : status === "miss" ? " missed" : "";
  return `No ${what}${verb} this day.`;
}

function EmptySlots({ day }: { day: ParlayDay }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { rows, noMarket } = emptySlots(day.results);
  const total = day.results.length;
  if (total === 0) return null;
  const bySlot = (slot: string) => rows.filter((r) => r.slot === slot);
  return (
    <>
      <button type="button" data-testid="parlay-empties-open" onClick={() => dialog.current?.showModal()} className="bt-empties">
        <span>{total} {total === 1 ? "slot" : "slots"} stayed empty</span><b>See why</b>
      </button>
      <dialog ref={dialog} data-testid="parlay-empties" aria-label="Empty slots" className="bt-sheet"
              onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
        <div>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="bt-shut"><X size={20} aria-hidden /></button>
          <h1>Empty slots</h1>
          <p className="mt-2 text-text-muted">When no ticket passes the rules, we write down which rule stopped it.</p>
          {(["16:45", "10:45"] as const).map((slot) => {
            const list = bySlot(slot);
            const none = [...noMarket].filter(([k]) => k.startsWith(slot));
            if (!list.length && !none.length) return null;
            return (
              <section key={slot}>
                <h2>{slot === "10:45" ? "10:45 AM" : "4:45 PM"}</h2>
                <ul className="bt-legs divide-y divide-surface-3">
                  {list.map((r, i) => (
                    <li key={i} data-testid="parlay-empty" className="py-3">
                      <p className="flex justify-between gap-3">
                        <span className="font-semibold">{TIER_NAME[r.tier] ?? r.tier}, {(r.scope === "cross_sport" ? "Mixed sports" : r.sport ?? "all sports").toLowerCase()}</span>
                        <span>{r.rule}</span>
                      </p>
                      {r.raw && r.raw !== r.rule && <p className="bt-note">{r.raw}</p>}
                    </li>
                  ))}
                  {none.map(([k, sp]) => (
                    <li key={k} className="py-3">
                      <p className="flex justify-between gap-3">
                        <span className="font-semibold">{TIER_NAME[k.split(" ")[1]] ?? k}</span>
                        <span>no eligible market</span>
                      </p>
                      <p className="bt-note">{sp.join(", ")}</p>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </dialog>
    </>
  );
}

export function ParlaysView({ day, today, days = null, tier: tier0 = "all", status: status0 = "all", initialLive = {}, poll = true,
                              placed: placed0 = [], builder }: {
  day: ParlayDay;
  today: string;
  /** The day menu (db/092); null keeps the arrows only. */
  days?: ParlayDayEntry[] | null;
  /** The filters, from the URL. */
  tier?: TierFilter;
  status?: StatusFilter;
  /** Live counts already read (none on the page: the client asks on open). */
  initialLive?: Record<string, GameLive>;
  /** Off only where there is no owner session to poll with. */
  poll?: boolean;
  /** The day's tickets marked placed on Kalshi (db/104). */
  placed?: number[];
  /** Bet $X to win $Y, over today's tickets. */
  builder?: React.ReactNode;
}) {
  const [placed, setPlaced] = useState<Set<number>>(() => new Set(placed0));
  const onPlaced = (id: number, yes: boolean) => setPlaced((s) => {
    const n = new Set(s);
    if (yes) n.add(id); else n.delete(id);
    return n;
  });
  const [tier, setTier] = useState<TierFilter>(tier0);
  const [status, setStatus] = useState<StatusFilter>(status0);
  const [live, setLive] = useState<Record<string, GameLive>>(initialLive);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [open, setOpen] = useState<number | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const sheet = useRef<HTMLDialogElement>(null);

  // Kalshi's settled legs on open tickets (display only: "Lost" as soon as a leg loses).
  const [settledLegs, setSettledLegs] = useState<Record<string, (number | null)[]>>({});
  const tickets = useMemo(() => sortTickets(day.tickets).map((t) => withSettled(t, settledLegs[String(t.id)])),
    [day.tickets, settledLegs]);
  const shown = tickets.filter((t) => matchesTier(t, tier) && matchesStatus(t, status));
  const counts = filterCounts(tickets, tier, status);
  // The filters ride in the URL (a reload or Back keeps them), without a navigation.
  useEffect(() => {
    window.history.replaceState(window.history.state, "", parlaysHref(day.day, tier, status));
  }, [day.day, tier, status]);
  const groups = {
    live: shown.filter((t) => stage(t, now) === "live"),
    pre: shown.filter((t) => stage(t, now) === "pre"),
    done: shown.filter((t) => stage(t, now) === "done"),
  };
  const anyLive = tickets.some((t) => stage(t, now) === "live");
  // Picking tickets to share (Dec 7): by id, so a ticket a filter hides stays picked.
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const stopPicking = () => { setPicking(false); setPicked(new Set()); };
  const pickedTickets = tickets.filter((t) => picked.has(t.id));
  // The open tickets with a leg under way or over: the ones Kalshi may have settled a leg of.
  const begunKey = day.tickets.filter((t) => !t.outcome && t.legs.some((l) => l.start !== undefined && l.start <= now))
    .map((t) => t.id).join(",");
  const begun = useMemo(() => (begunKey ? begunKey.split(",").map(Number) : []), [begunKey]);
  const refreshSettled = useCallback(async () => {
    if (!begun.length) return;
    const res = await pollSettled(begun);
    if (res.ok) setSettledLegs(res.legs);
  }, [begun]);

  // The tickets through a ref, never a dependency: refresh sets settledLegs, which makes new tickets,
  // which would make a new refresh, which the open effect runs again. That loop (Dec 4) kept a server
  // action in flight, and Next holds a navigation behind one, so the day arrows and menu did nothing.
  const ticketsRef = useRef(tickets);
  ticketsRef.current = tickets;
  const refresh = useCallback(async (onlyLive: boolean) => {
    void refreshSettled();
    const req = requests(ticketsRef.current, day.games,
      onlyLive ? (t) => stage(t, Math.floor(Date.now() / 1000)) === "live" : undefined);
    if (!req.length) return;
    const res = await pollParlays(req);
    if (res.ok) {
      setLive((prev) => ({ ...prev, ...res.games }));
      setLiveError(null);
    } else setLiveError(res.error);
  }, [day.games, refreshSettled]);

  // Once on open (photos and finals), then every 30 s while a ticket's game is on.
  useEffect(() => { if (poll) void refresh(false); }, [refresh, poll]);
  useEffect(() => {
    const tick = setInterval(() => setNow(Math.floor(Date.now() / 1000)), POLL_MS);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    if (!anyLive || !poll) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void refresh(true); }, POLL_MS);
    return () => clearInterval(timer);
  }, [anyLive, refresh, poll]);

  const details = (id: number) => { setOpen(id); sheet.current?.showModal(); };
  const openTicket = tickets.find((t) => t.id === open);
  const past = day.day !== today;
  // The status bar earns its place once tickets have ended different ways.
  const mixed = status !== "all" || (["open", "hit", "miss"] as const).filter((f) => tickets.some((t) => matchesStatus(t, f))).length > 1;
  const several = Object.values(groups).filter((g) => g.length).length > 1;

  const section = (key: keyof typeof groups, title: string) =>
    groups[key].length > 0 && (
      <section aria-label={title} data-testid={`parlays-${key}`}>
        {several && <h2 className="mb-2.5 text-2xl">{key === "live" && <i aria-hidden className="bt-dot" />}{title}</h2>}
        <div className="bt-tickets">
          {groups[key].map((t) => (
            <TicketTile key={t.id} t={t} games={day.games} live={live} now={now} onOpen={details} placed={placed.has(t.id)}
                        pick={picking ? { checked: picked.has(t.id), onToggle: () => setPicked((p) => togglePick(p, t.id)) } : undefined} />
          ))}
        </div>
      </section>
    );

  return (
    <section aria-labelledby="parlays-h" data-testid="parlays-page" data-day={day.day} className="bt-page bt-stack">
      <header className="flex items-center justify-between gap-3">
        <h1 id="parlays-h">{past ? dayLabel(day.day, today) : "Tonight\u2019s parlays"}</h1>
        {tickets.length > 0 && (
          <button type="button" data-testid="parlays-select" aria-pressed={picking} className="bt-quiet"
                  onClick={() => (picking ? stopPicking() : setPicking(true))}>{picking ? "Cancel" : "Share"}</button>
        )}
      </header>
      <DayNav day={day} today={today} days={days} tier={tier} status={status} />
      {past ? tickets.length > 0 && <DaySummary tickets={tickets} /> : builder}

      {tickets.length > 0 && (
        <div>
          <Seg label="Kind of ticket" testid="parlays-filter" options={TIER_FILTERS} value={tier} onChange={setTier}
               name={(f) => (f === "all" ? "All" : TIER_NAME[f])} sub={(f) => <span data-testid={`parlays-filter-${f}-n`}>{counts.tiers[f]}</span>} />
          {mixed && (
            <div role="group" aria-label="How it ended" className="bt-chips mt-3">
              {STATUS_FILTERS.map((f) => (
                <button key={f} type="button" data-testid={`parlays-status-${f}`} aria-pressed={status === f} onClick={() => setStatus(f)}>
                  {STATUS_NAME[f]} <span data-testid={`parlays-status-${f}-n`} className="opacity-70">{counts.statuses[f]}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {liveError && <p role="status" className="text-sm text-on-pace">{liveError}</p>}
      {picking && picked.size === 0 && <p role="status" className="bt-note">Tap the tickets you want to share.</p>}

      {shown.length === 0 && (
        <p data-testid="parlays-none" className="bt-empty">
          {day.tickets.length === 0
            ? (day.enabled === false ? "The parlay agents are off." : `No tickets ${past ? "this day" : "yet. They come at 10:45 AM and 4:45 PM"}.`)
            : noneText(tier, status)}
        </p>
      )}
      {section("live", "Playing now")}
      {section("pre", "Later")}
      {section("done", "Finished")}
      <EmptySlots day={day} />
      <p className="bt-note">Practice tickets, no real money. Place one yourself and it shows up in My Bets.</p>
      {picking && <div aria-hidden className="h-20" />}

      {picking && picked.size > 0 && (
        <ShareBar day={day.day} tickets={pickedTickets} games={day.games} live={live} now={now} onDone={stopPicking} />
      )}

      <dialog ref={sheet} aria-label="Ticket" data-testid="parlay-sheet" className="bt-sheet"
              onClick={(e) => { if (e.target === sheet.current) sheet.current?.close(); }} onClose={() => setOpen(null)}>
        <div>
          <button type="button" onClick={() => sheet.current?.close()} aria-label="Close" className="bt-shut"><X size={20} aria-hidden /></button>
          {openTicket && (
            <TicketDetails key={openTicket.id} t={openTicket} games={day.games} live={live} now={now} onPlaced={onPlaced}
                           onShare={() => { sheet.current?.close(); setPicking(true); setPicked(new Set([openTicket.id])); }} />
          )}
        </div>
      </dialog>
    </section>
  );
}
