import { GithubLogo } from "@phosphor-icons/react/dist/ssr";

import { Picture } from "@/components/feed/photo-wall";
import { appOf, hasPhoto, repoOwner, type TechApp } from "@/lib/feed/apps";
import type { FeedStory } from "@/lib/feed/types";

/** An app's icon: its GitHub picture, or the two drawn here. */
export function AppIcon({ app, owner }: { app: TechApp | null; owner: string | null }) {
  return (
    <span aria-hidden className="tech-icon" data-app={app ?? undefined}>
      {app === "hn" ? <span className="tech-letter">Y</span> : !owner || app === "github" ? <GithubLogo weight="fill" /> : null}
      {owner && <Picture id={0} src={`/api/pic/gh/${owner}`} />}
    </span>
  );
}

/** A story's own icon: the repo owner's face, or its app. */
export function StoryIcon({ story }: { story: Pick<FeedStory, "repo" | "sourceName"> }) {
  const app = appOf(story.sourceName);
  if (story.repo) return <AppIcon app={null} owner={repoOwner(story.repo)} />;
  return <AppIcon app={app?.key ?? null} owner={app?.owner ?? null} />;
}

/** A story's picture, over its icon on its app's color. */
export function Cover({ story, wide = false, eager = false }: { story: FeedStory; wide?: boolean; eager?: boolean }) {
  return (
    <span className="tech-cover" data-app={story.repo ? "github" : appOf(story.sourceName)?.key}>
      <StoryIcon story={story} />
      {hasPhoto(story.url) && <Picture id={story.id} wide={wide} eager={eager} />}
    </span>
  );
}
