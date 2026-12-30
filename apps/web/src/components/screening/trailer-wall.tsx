"use client";

import { Check, EyeSlash, Heart, Play, Plus } from "@phosphor-icons/react";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";

import { setShelf } from "@/app/(app)/screening/actions";
import { useReactions } from "@/components/feed/use-reactions";
import { whenWords, type FeedStory } from "@/lib/feed/types";
import { storyPic } from "@/lib/pictures/find";
import { groupTrailers, titleKey, type TrailerCard, type TrailerGroup } from "@/lib/screening/trailers";

import { useTrailerPlayer } from "./trailer-player";

// The trailers page (owner, Dec 29): the newest one fills the top, then a big
// still a title, its other clips under it. Love and Not interested teach For
// you; Not interested is about the movie, so all its clips go.

const DAY = 86_400_000;
const SHOW = [["all", "All"], ["movie", "Movies"], ["tv", "Shows"]] as const;

export function TrailerWall({ stories, now, latest, backdrop, listed, started }: {
  stories: FeedStory[]; now: number; latest: boolean;
  /** TMDB's wide picture for the first one. */
  backdrop: string | null;
  /** On the Watchlist, as "kind:tmdbId". */
  listed: string[];
  /** Watching or watched already: no Watchlist button. */
  started: string[];
}) {
  const { list, saving, error, react, toastView } = useReactions(stories, "screening");
  const { play, player } = useTrailerPlayer();
  const [show, setShow] = useState<(typeof SHOW)[number][0]>("all");
  const here = new Set(list.map((s) => s.id));
  const gone = new Set(stories.filter((s) => !here.has(s.id)).map(titleKey));
  const all = groupTrailers(list.filter((s) => !gone.has(titleKey(s))));
  const groups = show === "all" ? all : all.filter((g) => g.title?.kind === show);
  const first = groupTrailers(stories)[0].key;
  const acts = (g: TrailerGroup) => (
    <Acts key={`${g.key}-acts`} g={g} listed={started.includes(g.key) ? null : listed.includes(g.key)} onReact={(r) => react(g.story, r)} />
  );
  const [top, ...rest] = groups;
  const fresh = latest ? rest.filter((g) => now - Date.parse(g.story.publishedAt) < 7 * DAY) : [];
  const older = rest.slice(fresh.length);

  return (
    <div aria-busy={saving} data-testid={latest ? "feed-latest" : "trailers-for-you"}>
      {error && <p role="alert" data-testid="feed-error" className="tr-none text-danger">{error}</p>}
      {top && (
        <article data-testid="feed-card" data-story={top.story.id} className="tr-hero">
          <button type="button" className="tr-still" onClick={() => play(top.lead)} aria-label={`Play ${top.lead.name}, ${top.lead.line}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={top.key === first && backdrop ? backdrop : storyPic(top.lead.id, 960)} alt="" />
            <span className="tr-play"><Play size={30} weight="fill" aria-hidden /></span>
          </button>
          <div className="tr-copy">
            <Name g={top} big />
            <p>{top.lead.line}, {whenWords(top.story.publishedAt, top.story.publishedPrecision, now)}</p>
            {acts(top)}
            <Clips clips={top.more} play={play} />
          </div>
        </article>
      )}
      <div className="scr-chips tr-kinds" role="group" aria-label="Show">
        {SHOW.map(([k, label]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>{label}</button>)}
      </div>
      {!top && <p className="scr-none tr-none">{show === "movie" ? "No movies on this page." : show === "tv" ? "No shows on this page." : "That's all of them."}</p>}
      {([["This week", fresh], [fresh.length ? "Earlier" : "", older]] as const).map(([name, some]) => some.length > 0 && (
        <section key={name || "rest"} aria-label={name || "More trailers"} className="tr-group">
          {name && <h2>{name}</h2>}
          <ul className="tr-list">
            {some.map((g) => (
              <li key={g.key} data-testid="feed-card" data-story={g.story.id}>
                <button type="button" className="tr-still" onClick={() => play(g.lead)} aria-label={`Play ${g.lead.name}, ${g.lead.line}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={storyPic(g.lead.id, 960)} alt="" loading="lazy" />
                  <span className="tr-play"><Play size={20} weight="fill" aria-hidden /></span>
                </button>
                <div className="tr-under">
                  <div>
                    <Name g={g} />
                    <p>{g.lead.line}, {whenWords(g.story.publishedAt, g.story.publishedPrecision, now)}</p>
                  </div>
                  {acts(g)}
                </div>
                <Clips clips={g.more} play={play} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p aria-live="polite" className="sr-only">{saving ? "Saving" : ""}</p>
      {player}
      {toastView}
    </div>
  );
}

function Name({ g, big = false }: { g: TrailerGroup; big?: boolean }) {
  const T = big ? "h2" : "h3";
  return (
    <T>
      {g.title
        ? <Link data-testid="trailer-title" href={`/screening/title/${g.title.kind}/${g.title.tmdbId}`}>{g.lead.name}</Link>
        : <span data-testid={g.story.trailer?.status === "unmatched" ? "trailer-unmatched" : undefined}>{g.lead.name}</span>}
      {g.story.isTest && <small data-testid="feed-test"> test</small>}
    </T>
  );
}

function Acts({ g, listed, onReact }: { g: TrailerGroup; listed: boolean | null; onReact: (r: "love" | "not_interested") => void }) {
  const [on, setOn] = useOptimistic(listed);
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const list = () => start(async () => {
    if (!g.title) return;
    setOn(!on);
    const r = await setShelf({ ...g.title, shelf: on ? null : "want" }).catch(() => ({ ok: false }));
    setFailed(!r.ok);
  });
  const name = g.lead.name;
  return (
    <div className="tr-acts" aria-busy={pending}>
      <button type="button" data-testid="react-love" aria-pressed={g.story.loved} aria-label={`Love ${name}`} onClick={() => onReact("love")}>
        <Heart size={22} weight={g.story.loved ? "fill" : "regular"} aria-hidden />
      </button>
      {g.title && on !== null && (
        <button type="button" data-testid="trailer-watchlist" aria-pressed={on} aria-label={`${name} on your Watchlist`} onClick={list}>
          {on ? <Check size={22} weight="bold" aria-hidden /> : <Plus size={22} weight="bold" aria-hidden />}
        </button>
      )}
      <button type="button" data-testid="react-not_interested" aria-label={`Not interested in ${name}`} onClick={() => onReact("not_interested")}>
        <EyeSlash size={22} aria-hidden />
      </button>
      {failed && <span role="alert">That didn&apos;t save. Try again.</span>}
    </div>
  );
}

function Clips({ clips, play }: { clips: TrailerCard[]; play: (t: TrailerCard) => void }) {
  if (!clips.length) return null;
  return (
    <ul className="tr-clips" aria-label="More clips">
      {clips.map((c) => (
        <li key={c.id}>
          <button type="button" onClick={() => play(c)} aria-label={`Play ${c.name}, ${c.line}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={storyPic(c.id)} alt="" loading="lazy" />
            <span>{c.line}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
