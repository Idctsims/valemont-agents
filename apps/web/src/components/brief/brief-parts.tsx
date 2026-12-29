"use client";

import { BRIEF_CONTEXT, useWags } from "@/components/wags/wags-provider";
import { briefDay, briefTime, isLate, type Brief } from "@/lib/brief/types";

/** When it was written, with the date on a past one and the quiet tags. */
export function BriefLabel({ brief, withDate = false }: { brief: Brief; withDate?: boolean }) {
  return (
    <span data-testid="brief-label" className="day-label">
      <span>Written {withDate ? `${briefDay(brief.date)}, ` : ""}{briefTime(brief.createdAt)}</span>
      {brief.fallback && <span data-testid="brief-plain">plain mode</span>}
      {isLate(brief.createdAt) && <span data-testid="brief-late">late</span>}
      {brief.isTest && <span data-testid="brief-test">test</span>}
    </span>
  );
}

/** Opens Wags on the brief: "Context · Brief". */
export function AskWagsAboutThis() {
  const wags = useWags();
  return (
    <button
      type="button"
      onClick={() => wags.open(BRIEF_CONTEXT)}
      data-testid="brief-ask-wags"
      className="day-go"
    >
      Ask Wags about it
    </button>
  );
}
