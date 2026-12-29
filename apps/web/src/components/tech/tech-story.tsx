import { ArrowLeft } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

import { appOf, newStars, techFrom, techLine, techTitle, techWhy } from "@/lib/feed/apps";
import { SURGE_LABEL, starCount, type FeedStory } from "@/lib/feed/types";

import { Cover, StoryIcon } from "./cover";
import { StoryActs } from "./story-acts";
import { Rows } from "./tech-shelf";

/** One tech story: its picture, what it says, why it's for the owner. */
export function TechStory({ story, more, now }: { story: FeedStory; more: FeedStory[]; now: number }) {
  const app = appOf(story.sourceName);
  const why = techWhy(story);
  const fresh = story.repo && newStars(story.repo);
  return (
    <article className="tech tech-page" data-testid="tech-story" data-loved={story.loved || undefined}>
      <div className="tech-top">
        <Cover story={story} wide eager />
        <Link href={app ? `/tech?app=${app.key}` : "/tech"} aria-label="Back to Tech Hub" data-testid="story-to-tech" className="tech-back"><ArrowLeft size={22} aria-hidden /></Link>
      </div>
      <p className="tech-by" data-testid="feed-meta">
        <StoryIcon story={story} />
        {story.repo ? techFrom(story) : techLine(story, now)}
        {story.isTest && <span data-testid="feed-test">test</span>}
      </p>
      <h1>{techTitle(story)}</h1>
      {story.summary && <p data-testid="feed-summary" className="tech-text">{story.summary}</p>}
      {story.repo && (
        <div data-testid="repo-facts">
          <dl className="tech-stars">
            {fresh && <div data-testid="repo-stars-7d" data-estimate={story.repo.stars7dSource !== "measured" || undefined}><dd>{fresh.count}</dd><dt>{fresh.label}</dt></div>}
            {story.repo.stars !== null && !(fresh && story.repo.stars7dSource === "since_created") && (
              <div data-testid="repo-stars"><dd>{starCount(story.repo.stars)}</dd><dt>stars in all</dt></div>
            )}
          </dl>
          {story.repo.surge && <p data-testid="repo-surge" className="tech-note" title={SURGE_LABEL}>That jump in stars looks unusual. Nobody has checked it.</p>}
          {(story.repo.language || story.repo.topics.length > 0) && (
            <p className="tech-note">
              {story.repo.language && <span data-testid="repo-language">{story.repo.language}</span>}
              {story.repo.topics.map((t) => <span key={t} data-testid="repo-topic">{t}</span>)}
            </p>
          )}
        </div>
      )}
      {why && <p data-testid="feed-why" className="tech-why"><b>Why it&apos;s for you</b>{why}</p>}
      <StoryActs key={story.id} id={story.id} url={story.url} repo={!!story.repo} loved={story.loved} />
      {story.outlets.length > 0 && (
        <p className="tech-note" data-testid="feed-outlets">
          Also at {story.outlets.map((o) => <a key={o.name} href={o.url} target="_blank" rel="noopener noreferrer">{o.name}</a>)}
        </p>
      )}
      {more.length > 0 && (
        <section className="tech-part">
          <h2>More from {app?.name ?? "Tech Hub"}</h2>
          <Rows stories={more} now={now} />
        </section>
      )}
    </article>
  );
}
