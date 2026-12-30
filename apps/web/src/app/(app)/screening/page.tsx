import type { Metadata } from "next";

import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CaretLeft } from "@phosphor-icons/react/ssr";

import { TmdbAttribution } from "@/components/screening/attribution";
import { Front } from "@/components/screening/front";
import { ScreenTone } from "@/components/screening/screen";
import { TrailerWall } from "@/components/screening/trailer-wall";
import { requireOwner } from "@/lib/auth";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { pageFromParam } from "@/lib/feed/types";
import { wideTitle } from "@/lib/screening/big";
import { shelves, titleStates, upcoming } from "@/lib/screening/data";
import { likeHref, parseLike } from "@/lib/screening/like";
import { forYou, seenPassProgress } from "@/lib/screening/recs";
import { groupTrailers } from "@/lib/screening/trailers";
import { newTrailers, trailerStories } from "@/lib/screening/trailers-data";
import { screeningTabFromParam, trailerViewFromParam, yearOf, type TrailerView } from "@/lib/screening/types";
import { held } from "@/lib/home/held";
import { toned } from "@/lib/pictures/tone";
import { tmdbImage } from "@/lib/tmdb/services";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Screening Room" };

// The Screening Room (Chat 4; docs/screening.md; the big screen, owner, Dec 29).
//   Front     six picks from your taste (db/053), the first filling the
//             screen, each painting the page its own colour; what you're
//             watching; a mood row (TMDB, no AI); new trailers; what's coming
//             up; the other picks; Watchlist and Watched.
//   Trailers  ?tab=trailers: the trailers pillar, newest first or For you, one
//             card a title, with reactions (pillar screening only,
//             feed_pillar_guard).
//   Search    /screening/find: names and feelings in one box.
// A test title or trailer shows only to a request with the verified e2e
// marker. TMDB's attribution closes the page.

type Params = Record<"tab" | "page" | "view" | "like" | "label" | "year" | "shelf", string | string[] | undefined>;
type Supabase = Awaited<ReturnType<typeof createClient>>;

const PICKS = 6;
const REEL = 10;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function ScreeningPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireOwner();
  const params = await searchParams;
  // "More like this" used to land here; a saved link still works.
  const like = parseLike(one(params.like), one(params.label), one(params.year));
  if (like) redirect(likeHref(like.kind as "movie" | "tv", like.id!, like.label, like.year ? String(like.year) : null));
  const supabase = await createClient();
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  if (screeningTabFromParam(params.tab) === "trailers") {
    return <Trailers page={pageFromParam(params.page)} view={trailerViewFromParam(params.view)} withTests={withTests} supabase={supabase} />;
  }

  const [s, recs, pass, trailers] = await Promise.all([
    shelves(supabase, { withTests }), forYou(supabase, { withTests }), seenPassProgress(supabase, { withTests }),
    held("new trailers", newTrailers(supabase, { withTests, limit: REEL })),
  ]);
  const top = recs.slice(0, PICKS);
  const [picked, keeping] = await Promise.all([
    Promise.all(top.map((r) => wideTitle(r.kind, r.tmdbId, r.posterPath))),
    Promise.all(s.watching.map(async (t) => ({ ...t, ...(await wideTitle(t.kind, t.tmdbId, null)) }))),
  ]);
  return (
    <Front
      picks={top.map((r, i) => ({
        titleId: r.titleId, tmdbId: r.tmdbId, kind: r.kind, name: r.name, year: yearOf(r.releaseDate), because: r.because,
        service: r.tonight[0] ?? null, backdropPath: picked[i].backdropPath, posterPath: r.posterPath, tone: picked[i].tone, isTest: r.isTest,
      }))}
      more={recs.slice(PICKS).map((r) => ({
        titleId: r.titleId, tmdbId: r.tmdbId, kind: r.kind, name: r.name, posterPath: r.posterPath, service: r.tonight[0] ?? null, isTest: r.isTest,
      }))}
      keeping={keeping}
      trailers={(trailers ?? []).map((t) => t.lead)}
      soon={upcoming(s.all)}
      seen={{ left: pass.total - pass.answered, total: pass.total }}
      shelf={one(params.shelf) === "finished" ? "finished" : "want"}
      want={s.want} finished={s.finished} finishedTotal={s.finishedTotal}
    />
  );
}

async function Trailers({ page, view, withTests, supabase }: { page: number; view: TrailerView; withTests: boolean; supabase: Supabase }) {
  const latest = view === "latest";
  const feed = await trailerStories(supabase, { order: view, page, withTests });
  const titles = groupTrailers(feed.stories).flatMap((g) => g.title ?? []);
  const top = titles.length ? groupTrailers(feed.stories)[0].title : null;
  const [states, wide] = await Promise.all([
    titleStates(supabase, titles, { withTests }),
    top ? wideTitle(top.kind, top.tmdbId, null) : null,
  ]);
  const href = (p: number) => `/screening?tab=trailers${latest ? "" : "&view=for_you"}${p > 1 ? `&page=${p}` : ""}`;
  // Display only ("3 hr ago"): rendered per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  return (
    <div className="scene screen" style={toned(wide?.tone)}>
      <ScreenTone page={wide?.tone?.page ?? null} />
      <section aria-label="Trailers" data-testid="trailers" data-view={view}>
        <div className="tr-bar">
          <Link href="/screening" aria-label="Back to the Screening Room" className="scr-round"><CaretLeft size={22} weight="bold" aria-hidden /></Link>
          <h1>Trailers</h1>
          <nav aria-label="Trailer order" data-testid="trailer-views">
            {([["latest", "New", "/screening?tab=trailers"], ["for_you", "For you", "/screening?tab=trailers&view=for_you"]] as const).map(([v, label, to]) => (
              <Link key={v} href={to} data-testid={`trailer-view-${v}`} aria-current={v === view ? "page" : undefined}>{label}</Link>
            ))}
          </nav>
        </div>
        {feed.stories.length === 0 ? (
          <p data-testid="feed-empty" className="scr-none tr-none">{page > 1 ? "Nothing more." : "No trailers yet. New ones arrive through the day."}</p>
        ) : (
          <TrailerWall
            key={`${view}-${page}`} stories={feed.stories} now={now} latest={latest}
            backdrop={tmdbImage(wide?.backdropPath, "w1280")}
            listed={[...states].filter(([, t]) => t.shelf === "want").map(([k]) => k)}
            started={[...states].filter(([, t]) => t.shelf && t.shelf !== "want").map(([k]) => k)}
          />
        )}
        {(page > 1 || feed.hasMore) && (
          <nav aria-label="Trailer pages" className="scr-go tr-pages">
            {page > 1 && <Link href={href(page - 1)} className="scr-glass">{latest ? "Newer" : "Back"}</Link>}
            {feed.hasMore && <Link href={href(page + 1)} data-testid="feed-older" className="scr-glass">{latest ? "Older trailers" : "More trailers"}</Link>}
          </nav>
        )}
      </section>
      <TmdbAttribution />
    </div>
  );
}
