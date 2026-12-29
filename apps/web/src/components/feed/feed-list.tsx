"use client";

import { cardWhen, type FeedStory, type Pillar } from "@/lib/feed/types";

import { FeedCard } from "./feed-card";
import { useReactions } from "./use-reactions";

/** A feed as a list of cards, with reactions (use-reactions.tsx). While any
 * action is in flight the list is aria-busy and says "saving". */
export function FeedList({ stories, pillar, now, testId }: { stories: FeedStory[]; pillar: Pillar; now: number; testId: string }) {
  const { list, saving, error, react, toastView } = useReactions(stories, pillar);
  return (
    <div aria-busy={saving} data-testid={testId}>
      {error && (
        <p role="alert" data-testid="feed-error" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      {list.length > 0 && (
        <ul className="mt-2 border-t border-border">
          {list.map((s) => (
            <FeedCard key={s.id} story={s} pillar={pillar} when={cardWhen(s.publishedAt, s.publishedPrecision, now)} onReact={(r) => react(s, r)} />
          ))}
        </ul>
      )}
      <p aria-live="polite" className="sr-only">
        {saving ? "Saving" : ""}
      </p>
      {toastView}
    </div>
  );
}
