import Link from "next/link";

import type { FeedStory, FeedTab, Pillar } from "@/lib/feed/types";

import { PhotoWall } from "./photo-wall";

export type WallChip = { key: string; label: string; href: string; on: boolean };

/** News and Sports News: the title, the two orders, the chips and the photo
 * wall. For you is the learned order; Latest is newest first. */
export function WallSection({
  name, pillar, tab, tabHref, chips, chipTestId, chipsLabel, stories, page, pageHref, hasMore, now, empty, children,
}: {
  name: string;
  pillar: Pillar;
  tab: FeedTab;
  tabHref: (t: FeedTab) => string;
  chips: WallChip[];
  chipTestId: string;
  chipsLabel: string;
  stories: FeedStory[];
  page: number;
  pageHref: (p: number) => string;
  hasMore: boolean;
  now: number;
  empty: string;
  /** Between the title and the chips (Sports' faces). */
  children?: React.ReactNode;
}) {
  const latest = tab === "latest";
  return (
    <section id="stories" aria-label={name} data-testid="feed" className="scroll-mt-6">
      <div className="flex items-end justify-between gap-4">
        <h1 className="font-display text-4xl text-text lg:text-5xl">{name}</h1>
        <nav aria-label="Order" data-testid="feed-tabs" className="flex gap-1">
          {([["for-you", "For you"], ["latest", "Latest"]] as const).map(([t, label]) => (
            <Link key={t} href={tabHref(t)} data-testid={`feed-tab-${t}`} aria-current={t === tab ? "page" : undefined}
              className={`tap inline-flex items-center px-2 text-sm ${t === tab ? "font-medium text-text underline underline-offset-4" : "text-text-muted hover:text-text"}`}>
              {label}
            </Link>
          ))}
        </nav>
      </div>
      {children}
      <nav aria-label={chipsLabel} data-testid={`${chipTestId}s`} className="wall-chips">
        {chips.map((c) => (
          <Link key={c.key} href={c.href} data-testid={`${chipTestId}-${c.key}`} aria-current={c.on ? "page" : undefined}>{c.label}</Link>
        ))}
      </nav>

      {stories.length === 0 ? (
        <p data-testid="feed-empty" className="py-10 text-center text-text-muted">{page > 1 ? "Nothing older." : empty}</p>
      ) : (
        <PhotoWall
          key={`${tab}-${page}-${chips.find((c) => c.on)?.key}`}
          stories={stories} pillar={pillar} now={now} name={name}
          testId={latest ? "feed-latest" : "feed-for-you"}
          more={hasMore ? pageHref(page + 1) : null}
        />
      )}

      {(page > 1 || hasMore) && (
        <nav aria-label="Pages" className="mt-6 flex justify-center gap-2">
          {page > 1 && <Link href={pageHref(page - 1)} className="tap inline-flex items-center rounded-pill border border-border px-5 text-text">{latest ? "Newer" : "Back"}</Link>}
          {hasMore && <Link data-testid="feed-older" href={pageHref(page + 1)} className="tap inline-flex items-center rounded-pill border border-border px-5 font-medium text-text">{latest ? "Older stories" : "More stories"}</Link>}
        </nav>
      )}
    </section>
  );
}
