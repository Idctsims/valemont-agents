"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { TeamLogo, splitVars } from "@/components/home/team-logo";
import { startLabel, statusLabel } from "@/lib/gameday/slate";
import { gameLine, gameTitle } from "@/lib/home/day";
import { COUNT_WORD, EMPTY_OFFICE, briefing, type Edge, type Office, type Screen } from "@/lib/wags/office";

// Wags's office (the approved mock, owner, Dec 29): the man at his desk, the
// city behind him, and a big screen that shows what you are talking about.

let cached: { at: number; office: Promise<Office> } | null = null;
const KEEP_MS = 5 * 60_000;

function fetchOffice(): Promise<Office> {
  if (!cached || Date.now() - cached.at > KEEP_MS) {
    const office = fetch("/api/wags/office").then((r) => (r.ok ? (r.json() as Promise<Office>) : Promise.reject(new Error(String(r.status)))));
    office.catch(() => (cached = null));
    cached = { at: Date.now(), office };
  }
  return cached.office;
}

/** The screen's pictures; the office works without them. */
export function useOffice(): Office | null {
  const [office, setOffice] = useState<Office | null>(null);
  useEffect(() => {
    let on = true;
    fetchOffice().then((o) => on && setOffice(o), () => on && setOffice(EMPTY_OFFICE));
    return () => {
      on = false;
    };
  }, []);
  return office;
}

export type Mood = "office" | "toast" | "think";

const SKYLINE = [34, 58, 30, 72, 48, 40, 66, 36, 54, 28, 62, 44];

export function Room({ mode, mood, tv, children }: { mode: "open" | "brief" | "talk"; mood: Mood; tv?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className={`office-room office-${mode}`}>
      <div aria-hidden className="office-window">{SKYLINE.map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</div>
      <div aria-hidden className="office-sill" />
      {tv && <div className="office-tv">{tv}</div>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/art/wags-${mood}.svg`} alt="" className="office-man" />
      <div aria-hidden className="office-desk" />
      {children}
    </div>
  );
}

/** One subject on the big screen. Nothing to show falls back to the city. */
export function OnScreen({ screen, office, one = false }: { screen: Screen; office: Office | null; one?: boolean }) {
  if (screen === "edges") return <Edges />;
  if (!office) return <div className="tv-city" />;
  if (screen === "films" && office.films.length) {
    const [a, b, c] = office.films;
    return (
      <div className="tv-films">
        {[b, a, c].filter(Boolean).map((f) => (
          <Link key={f.href} href={f.href} aria-label={f.name} className={f === a ? "on" : ""}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.poster} alt="" />
          </Link>
        ))}
      </div>
    );
  }
  if (screen === "games" && office.games.length) {
    return (
      <div className="tv-games">
        {office.games.slice(0, one ? 1 : 3).map((g) => {
          const [a, h] = g.tm!;
          return (
            <Link key={g.id} href={`/gameday/${g.id}`} aria-label={`${gameTitle(g)}, ${statusLabel(g) ?? gameLine(g)}`} className="split" style={splitVars(a.color, h.color)}>
              <TeamLogo logo={a.logo} name={a.nick ?? ""} className="tv-logo" />
              <span className="tv-when">{statusLabel(g) ?? startLabel(g)}</span>
              <TeamLogo logo={h.logo} name={h.nick ?? ""} className="tv-logo" />
            </Link>
          );
        })}
      </div>
    );
  }
  if (screen === "ventures" && office.ventures.length) {
    return (
      <div className="tv-spines">
        {office.ventures.slice(0, 8).map((v, i) => (
          <Link key={v.slug} href={`/ventures/${v.slug}`} className={v.moving ? "lit" : ""} style={{ height: `${[92, 74, 84, 68, 78, 70, 88, 72][i]}%` }}>
            <span>{v.name}</span>
          </Link>
        ))}
      </div>
    );
  }
  return (
    <div className="tv-city">
      {office.goals.map((g) => (
        <Link key={g.id} href="/goals?view=week" aria-label={`${g.title}, ${g.percent}%`} className="tv-tower" style={{ "--p": `${g.percent}%` } as React.CSSProperties} />
      ))}
    </div>
  );
}

function Edges() {
  const [edges, setEdges] = useState<Edge[] | null>(null);
  useEffect(() => {
    let on = true;
    fetch("/api/wags/office?t=edges")
      .then((r) => (r.ok ? r.json() : { edges: [] }))
      .then((d: { edges: Edge[] }) => on && setEdges(d.edges), () => on && setEdges([]));
    return () => {
      on = false;
    };
  }, []);
  if (!edges?.length) return <div className="tv-note">{edges ? "No bet is priced under what it's worth right now" : "Pulling up the board"}</div>;
  return (
    <div className="tv-edges">
      {edges.map((e) => (
        <div key={e.market}>
          <p>{e.market}</p>
          <span className="tv-bar">
            <i style={{ width: `${e.worth}%` }} />
            <i style={{ width: `${e.cost}%` }} />
            <b>Costs {e.cost}¢</b>
            <b>Worth {e.worth}¢</b>
          </span>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ the first look

export const ASKS = [
  { label: "What should I watch?", screen: "films" },
  { label: "What's on tonight?", screen: "games" },
  { label: "Best edges tonight", screen: "edges" },
  { label: "Add a goal", screen: "goals", prefill: "Add a goal: " },
  { label: "Should I start something new?", screen: "ventures" },
] as const satisfies readonly { label: string; screen: Screen; prefill?: string }[];
export type Ask = (typeof ASKS)[number];

/** Follow-ups once a thread is going. */
export const MORE_ASKS = ["What should I focus on today?", "What's on tonight?", "What should I watch?", "Best edges tonight", "Summarize my week"];

export function FrontOffice({ office, onPick }: { office: Office | null; onPick: (a: Ask) => void }) {
  const [step, setStep] = useState<number | null>(null);
  // His own page lists the earlier threads itself.
  const onWagsPage = usePathname().startsWith("/wags");
  const points = office ? briefing(office) : [];
  const at = step === null ? null : points[step];
  return (
    <div data-testid="wags-starters">
      {at ? (
        <Room mode="brief" mood="toast" tv={<OnScreen key={at.screen} screen={at.screen} office={office} one />}>
          <span aria-hidden className="office-steps">{points.map((p, i) => <i key={p.screen} className={i <= step! ? "on" : ""} />)}</span>
          <p role="status" className="office-says font-display">{at.line}</p>
          <div className="office-acts">
            <Link href={at.action.href} className="office-go">{at.action.label}</Link>
            {step! + 1 < points.length ? (
              <button type="button" onClick={() => setStep(step! + 1)}>Next</button>
            ) : (
              <button type="button" onClick={() => setStep(null)}>We&apos;re good</button>
            )}
          </div>
        </Room>
      ) : (
        <Room mode="open" mood="office">
          <h2 className="office-hello font-display">{points.length ? `${COUNT_WORD[points.length]}, boss.` : "What do you need, boss?"}</h2>
          <div className="office-acts">
            {points.length > 0 && <button type="button" className="office-go" onClick={() => setStep(0)}>Let&apos;s hear it</button>}
            {!onWagsPage && <Link href="/wags">Earlier</Link>}
          </div>
        </Room>
      )}
      <div className="office-asks">
        {ASKS.map((a) => (
          <button key={a.label} type="button" onClick={() => onPick(a)} className={`ask-${a.screen}`}>
            <span className="font-display">{a.label}</span>
            <AskArt screen={a.screen} office={office} />
          </button>
        ))}
      </div>
    </div>
  );
}

function AskArt({ screen, office }: { screen: Screen; office: Office | null }) {
  if (screen === "films") {
    /* eslint-disable-next-line @next/next/no-img-element */
    return <span aria-hidden className="ask-posters">{office?.films.slice(0, 2).map((f) => <img key={f.href} src={f.poster} alt="" />)}</span>;
  }
  if (screen === "games") {
    const tm = office?.games[0]?.tm;
    return <span aria-hidden className="ask-logos">{tm?.map((t, i) => <TeamLogo key={i} dark={false} logo={t.logo} name={t.nick ?? ""} className="tv-logo" />)}</span>;
  }
  if (screen === "edges") return <span aria-hidden className="ask-chart"><i /><i /><i /><i /></span>;
  if (screen === "goals") return <span aria-hidden className="ask-tower">{Array.from({ length: 8 }, (_, i) => <i key={i} />)}</span>;
  return <span aria-hidden className="ask-spines">{(office?.ventures ?? []).slice(0, 7).map((v) => <i key={v.slug} className={v.moving ? "lit" : ""} />)}</span>;
}

