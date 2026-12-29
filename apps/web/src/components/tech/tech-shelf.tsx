import { Trophy } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

import { shelfApps, techFrom, techLine, techTitle, techWhy, type Shelf, type TechApp } from "@/lib/feed/apps";
import type { FeedStory } from "@/lib/feed/types";

import { AppIcon, Cover, StoryIcon } from "./cover";

// Tech Hub as a shelf of apps (the approved mock, owner, Dec 29). Tap an app
// for its news; with none picked, the front: the companies' own news, repos
// worth a try, and what people are talking about.

export type TechList = {
  /** Said over the list; null under a picked app, whose icon is lit. */
  title: string | null;
  stories: FeedStory[];
  page: number;
  hasMore: boolean;
  pageHref: (p: number) => string;
};

const storyHref = (s: FeedStory) => `/tech/story/${s.id}`;

export function TechShelf({ open, fresh, now, front, list }: {
  open: TechApp | null;
  fresh: Partial<Record<TechApp, number>>;
  now: number;
  front?: Shelf;
  list?: TechList;
}) {
  const [first, ...rest] = list?.stories ?? [];
  const lead = list ? (list.page === 1 && !list.title ? first : undefined) : front?.hero;
  const rows = list ? (lead ? rest : list.stories) : [];
  const bare = list ? list.stories.length === 0 : !front?.hero && !front?.landed.length && !front?.talk.length && !front?.tries.length;
  return (
    <div className="tech" data-testid="feed">
      <h1>Tech Hub</h1>
      <nav aria-label="Apps" data-testid="tech-apps" className="tech-apps">
        {shelfApps(fresh, open).map((a) => {
          const n = fresh[a.key] ?? 0;
          return (
            <Link key={a.key} href={a.key === open ? "/tech" : `/tech?app=${a.key}`} data-testid={`tech-app-${a.key}`} aria-current={a.key === open ? "page" : undefined} scroll={false}>
              <span className="tech-app">
                <AppIcon app={a.key} owner={a.owner} />
                {n > 0 && <span className="tech-badge">{n > 99 ? "99+" : n}<span className="sr-only"> new</span></span>}
              </span>
              {a.name}
            </Link>
          );
        })}
      </nav>

      {lead && <Lead story={lead} now={now} />}

      {bare && (
        <p data-testid="feed-empty" className="tech-none">
          {list && list.page > 1 ? "Nothing older." : list && !list.title ? "Nothing from them yet." : "No stories yet. They come in every half hour."}
        </p>
      )}

      {list && (
        <section aria-label={list.title ?? "Stories"} data-testid="feed-latest" className="tech-part">
          {list.title && <h2>{list.title}</h2>}
          <Rows stories={rows} now={now} />
          {(list.page > 1 || list.hasMore) && (
            <nav aria-label="Pages" className="tech-pages">
              {list.page > 1 && <Link href={list.pageHref(list.page - 1)}>Newer</Link>}
              {list.hasMore && <Link data-testid="feed-older" href={list.pageHref(list.page + 1)}>Older stories</Link>}
            </nav>
          )}
        </section>
      )}

      {front && (
        <>
          {front.prize && (
            <Link href={storyHref(front.prize)} data-testid="tech-credits" className="tech-prize">
              <Trophy size={52} weight="fill" aria-hidden />
              <span>
                <b>{techTitle(front.prize)}</b>
                Free credits from {techFrom(front.prize)}
              </span>
            </Link>
          )}
          {front.landed.length > 0 && (
            <section className="tech-part">
              <h2>Just landed</h2>
              <Rows stories={front.landed} now={now} />
            </section>
          )}
          {front.tries.length > 0 && (
            <section className="tech-part">
              <h2>Worth a try</h2>
              <ul className="tech-tries">
                {front.tries.map((s) => (
                  <li key={s.id} data-testid="feed-card" data-story={s.id}>
                    <Link href={storyHref(s)}>
                      <StoryIcon story={s} />
                      <b>{techTitle(s)}</b>
                      <span className="tech-say">{techWhy(s) ?? s.summary ?? techLine(s, now)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {front.talk.length > 0 && (
            <section className="tech-part">
              <h2>What people are talking about</h2>
              <Rows stories={front.talk} now={now} />
            </section>
          )}
          {!bare && <nav aria-label="More" className="tech-pages"><Link data-testid="tech-all" href="/tech?feed=latest">Everything, newest first</Link></nav>}
        </>
      )}
    </div>
  );
}

function Lead({ story, now }: { story: FeedStory; now: number }) {
  return (
    <Link href={storyHref(story)} data-testid="feed-card" data-story={story.id} className="tech-lead">
      <Cover story={story} wide eager />
      <b>{techTitle(story)}</b>
      <span className="tech-say">{story.summary ?? techLine(story, now)}</span>
    </Link>
  );
}

export function Rows({ stories, now }: { stories: FeedStory[]; now: number }) {
  return (
    <ul className="tech-rows">
      {stories.map((s) => (
        <li key={s.id} data-testid="feed-card" data-story={s.id} data-loved={s.loved || undefined}>
          <Link href={storyHref(s)}>
            <Cover story={s} />
            <span>
              <b>{techTitle(s)}</b>
              <small data-testid="feed-meta">
                {techLine(s, now)}
                {s.isTest && <span data-testid="feed-test"> test</span>}
              </small>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
