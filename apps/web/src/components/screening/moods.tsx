"use client";

import { MagnifyingGlass } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { MOODS, type MoodCard, type MoodKey } from "@/lib/screening/moods";

import { PosterLink } from "./poster";

/** "What's the mood?": one tap for a row of what's on the owner's services. */
export function Moods() {
  const [mood, setMood] = useState<MoodKey>("romcom");
  const [rows, setRows] = useState<Partial<Record<MoodKey, MoodCard[] | "failed">>>({});
  const now = rows[mood];

  useEffect(() => {
    if (now) return;
    let live = true;
    fetch(`/api/screening/mood?m=${mood}`)
      .then(async (r) => (r.ok ? ((await r.json()) as { results: MoodCard[] }).results : "failed" as const))
      .catch(() => "failed" as const)
      .then((got) => { if (live) setRows((x) => ({ ...x, [mood]: got })); });
    return () => { live = false; };
  }, [mood, now]);

  return (
    <section aria-label="What's the mood?" data-testid="moods">
      <h2>What’s the mood?</h2>
      <Link href="/screening/find" className="scr-fake"><MagnifyingGlass size={20} aria-hidden /> A title, a person, or a mood</Link>
      <div role="group" aria-label="Moods" className="scr-chips">
        {MOODS.map((m) => (
          <button key={m.key} type="button" aria-pressed={m.key === mood} onClick={() => setMood(m.key)} data-testid={`mood-${m.key}`}>{m.label}</button>
        ))}
      </div>
      {now === "failed" ? (
        <p role="alert" className="scr-none">Couldn’t load these. <button type="button" className="underline" onClick={() => setRows((x) => ({ ...x, [mood]: undefined }))}>Try again</button></p>
      ) : now?.length === 0 ? (
        <p className="scr-none">Nothing in this mood on your services right now.</p>
      ) : (
        <ul data-testid="mood-row" aria-busy={!now} className="scr-reel">
          {now ? now.map((t) => <li key={`${t.kind}:${t.tmdbId}`}><PosterLink {...t} /></li>)
            : [0, 1, 2, 3, 4, 5].map((i) => <li key={i} aria-hidden className="scr-ghost" />)}
        </ul>
      )}
    </section>
  );
}
