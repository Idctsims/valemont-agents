"use client";

import { Heart } from "@phosphor-icons/react";
import Link from "next/link";
import { useState, useTransition } from "react";

import { reactToStory } from "@/app/(app)/feed/actions";
import { sendOpen } from "@/components/feed/use-reactions";
import type { CardReaction } from "@/lib/feed/types";

/** Read it, Love it, Not for me. Not for me takes the story off Tech Hub and
 * teaches it; Undo brings it back. */
export function StoryActs({ id, url, repo, loved: was }: { id: number; url: string; repo: boolean; loved: boolean }) {
  const [loved, setLoved] = useState(was);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  function send(reaction: CardReaction, show: (on: boolean) => void, on: boolean) {
    show(on);
    start(async () => {
      let said: string | null = null;
      try {
        const r = await reactToStory({ storyId: id, pillar: "tech", reaction });
        if (!r.ok) said = r.error;
      } catch {
        said = "That didn't save. Check the connection and try again.";
      }
      setError(said);
      if (said) show(!on);
    });
  }

  return (
    <div aria-busy={saving} data-testid="story-acts">
      {gone ? (
        <div role="status" className="tech-gone">
          <span>Taken off your Tech Hub. You&apos;ll see less like it.</span>
          <button type="button" data-testid="feed-undo" onClick={() => send("undo", setGone, false)}>Undo</button>
          <Link href="/tech">Back to Tech Hub</Link>
        </div>
      ) : (
        <div className="tech-acts">
          <a href={url} target="_blank" rel="noopener noreferrer" data-testid="feed-link" onClick={() => sendOpen(id, "tech")}>
            {repo ? "Open it on GitHub" : "Read it"}
          </a>
          <button type="button" data-testid="react-love" aria-pressed={loved} aria-label="Love it" onClick={() => send(loved ? "undo" : "love", setLoved, !loved)}>
            <Heart size={24} weight={loved ? "fill" : "regular"} aria-hidden />
          </button>
          <button type="button" data-testid="react-not-interested" onClick={() => send("not_interested", setGone, true)}>Not for me</button>
        </div>
      )}
      {error && <p role="alert" data-testid="feed-error" className="mt-3 text-sm text-danger">{error}</p>}
    </div>
  );
}
