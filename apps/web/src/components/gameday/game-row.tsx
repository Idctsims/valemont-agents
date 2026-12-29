"use client";

import { serviceFor } from "@/lib/gameday/services";
import { tvItems } from "@/lib/gameday/slate";

// The networks line and the live mark, shared by the game page, the search
// and the posters' neighbours.

/** One network: the gold chip when it streams on the owner's service (named in its title), else plain text. */
function Network({ name, service }: { name: string; service: string | null }) {
  if (!service) return <span data-testid="network">{name}</span>;
  return (
    <span
      data-testid="service-mark"
      data-service={service}
      title={`On your ${service}`}
      aria-label={`${name}, on your ${service}`}
      className="label-mono inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-pill bg-accent-strong px-2.5 text-on-accent-strong"
    >
      {name}
    </span>
  );
}

/** The networks line, shared by the card and the detail page. */
export function Networks({ tv, testId = "game-tv" }: { tv: readonly string[] | null | undefined; testId?: string }) {
  const items = tvItems(tv, serviceFor);
  return (
    <span data-testid={testId} className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {items.length === 0
        ? "Not listed"
        : items.map((it, i) => (
            <span key={it.name} className="inline-flex items-center gap-x-2">
              {i > 0 && <span aria-hidden className="text-text-muted">·</span>}
              <Network name={it.name} service={it.service} />
            </span>
          ))}
    </span>
  );
}

/** The pulsing red dot and LIVE, shared by the card and the section bar. */
export function LiveMark({ label = "Live" }: { label?: string }) {
  return (
    <span className="label-mono inline-flex items-center gap-1.5 text-live">
      <span aria-hidden className="relative inline-flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-pill bg-live opacity-60" />
        <span className="relative inline-flex size-2 rounded-pill bg-live" />
      </span>
      {label}
    </span>
  );
}
