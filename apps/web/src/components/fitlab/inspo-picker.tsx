"use client";

import { useState, useTransition } from "react";

import { inspoChoices, setFitInspo } from "@/app/(app)/lookbook/fits/actions";
import { button } from "@/components/ui/button";

// Compare a saved fit to any Inspo image (db/107; owner, Dec 4): the latest
// Inspo images, read when the picker opens; tapping one links it, and the
// fit's page shows the two side by side. "Stop comparing" clears the link.

export function InspoPicker({ fitId, currentId }: { fitId: number; currentId: number | null }) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<{ id: number; url: string | null }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();

  const show = () => run(async () => {
    setError(null);
    setOpen(true);
    const res = await inspoChoices();
    if (!res.ok) return setError(res.error);
    setChoices(res.choices);
  });

  const pick = (extractionId: number | null) => run(async () => {
    setError(null);
    const res = await setFitInspo({ fitId, extractionId });
    if (!res.ok) return setError(res.error);
    setOpen(false);
  });

  return (
    <section data-testid="inspo-picker" aria-busy={busy} className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {!open && (
          <button type="button" data-testid="inspo-pick-open" className={button.secondary} disabled={busy} onClick={show}>
            {currentId === null ? "Compare to an inspo" : "Change the inspo"}
          </button>
        )}
        {open && (
          <button type="button" className={button.ghost} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        )}
        {currentId !== null && (
          <button type="button" data-testid="inspo-clear" className={button.ghost} disabled={busy} onClick={() => pick(null)}>
            Stop comparing
          </button>
        )}
      </div>
      {open && (
        choices === null ? (
          !error && <p className="text-sm text-text-muted">Reading your Inspo…</p>
        ) : choices.length === 0 ? (
          <p className="text-sm text-text-muted">No Inspo images yet. Add screenshots on Inspo first.</p>
        ) : (
          <ul data-testid="inspo-choices" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {choices.map((c) => (
              <li key={c.id}>
                <button type="button" data-testid="inspo-choice" aria-pressed={c.id === currentId} disabled={busy}
                        aria-label={`Compare to Inspo ${c.id}`} onClick={() => pick(c.id)}
                        className={`block aspect-4/5 w-full overflow-hidden rounded-inner bg-surface focus-visible:outline-2 focus-visible:outline-accent ${c.id === currentId ? "outline-2 outline-accent" : ""}`}>
                  {c.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center p-2 text-center text-xs text-text-muted">No preview</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {error && <p role="alert" data-testid="inspo-pick-error" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
