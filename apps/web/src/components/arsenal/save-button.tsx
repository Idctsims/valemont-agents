"use client";

import { useOptimistic, useState, useTransition } from "react";

import { Star } from "@phosphor-icons/react";

import { setSaved } from "@/app/(app)/arsenal/actions";
import { saveLabel } from "@/lib/arsenal/types";

// Save to My Arsenal (Chat 5 Phase 2; db/059 arsenal_saves). On every card
// everywhere: today's references, the Power Word, Arm Me's cards. The
// star fills when it is kept; its name reads "Save", then "Saved", and
// aria-pressed carries the state too. At least 44 px. Optimistic, with the
// server's answer replacing it. Saving an Arm Me card is what sends it to
// the verifier (the database queues it), so `onChange` lets the card say
// "Checking" at once.

export function SaveButton({ refId, wordId, saved, label, testId = "card-save", onChange }: {
  refId?: number;
  wordId?: number;
  saved: boolean;
  /** What is saved, for the hover title. */
  label: string;
  testId?: string;
  onChange?: (saved: boolean) => void;
}) {
  const [state, setState] = useState(saved);
  const [shown, set] = useOptimistic(state, (_: boolean, v: boolean) => v);
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    const next = !shown;
    start(async () => {
      set(next);
      try {
        const res = await setSaved({ refId, wordId, saved: next });
        if (res.ok) {
          setState(next);
          onChange?.(next);
          setError(null);
        } else {
          setError(res.error);
        }
      } catch {
        setError("That didn't save. Check the connection and try again.");
      }
    });
  }

  return (
    <span className="pc-keep">
      <button type="button" data-testid={testId} data-saved={shown} aria-pressed={shown} aria-busy={busy}
              aria-label={saveLabel(shown)} title={shown ? `${label}: in your binder` : `Keep ${label} in your binder`}
              onClick={toggle}
              className="pc-star">
        <Star size={22} weight={shown ? "fill" : "regular"} aria-hidden />
      </button>
      {error && <span role="alert" data-testid="save-error" className="pc-err">{error}</span>}
    </span>
  );
}
