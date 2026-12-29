"use client";

import { useState, useTransition } from "react";

import { editThing } from "@/app/(app)/lookbook/things/actions";
import { SHELF_LABEL, SHELVES } from "@/lib/fitlab/things-kinds";

// What you can do with a thing (db/101 lets only its status, shelf and words
// change): shop it, say you got it, put it away, move it, leave a note.

export function ThingEdit({ id, status, shelf, notes, url, shop, facts }: {
  id: number; status: string; shelf: string; notes: string | null; url: string | null; shop: string | null; facts: [string, string][];
}) {
  const [busy, start] = useTransition();
  const [note, setNote] = useState(notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function save(patch: { status?: string; shelf?: string; notes?: string }) {
    start(async () => {
      const res = await editThing({ id, ...patch });
      setError(res.ok ? null : res.error);
      setSaved(res.ok && patch.notes !== undefined);
    });
  }
  const act = (next: string, label: string, main = false) => (
    <button type="button" data-testid={`thing-status-${next}`} className={main ? "cat-go" : "cat-soft"} disabled={busy} onClick={() => save({ status: next })}>{label}</button>
  );

  return (
    <div aria-busy={busy}>
      <div className="cat-acts">
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" data-testid="thing-link" className={status === "want" ? "cat-go" : "cat-soft"}>
            {status === "want" ? "Shop it" : shop ? `See it at ${shop}` : "See it at the shop"}
          </a>
        )}
        {status === "want" && <>{act("owned", "I got it", !url)}{act("archived", "Not anymore")}</>}
        {status === "owned" && act("archived", "I don't have it anymore")}
        {status === "archived" && <>{act("want", "I want it again", !url)}{act("owned", "It's mine")}</>}
      </div>
      <dl className="cat-facts">
        <div>
          <dt id="thing-shelf">Goes in</dt>
          <dd>
            <span role="group" aria-labelledby="thing-shelf" className="cat-seg">
              {SHELVES.map((s) => (
                <button key={s} type="button" data-testid={`thing-shelf-${s}`} aria-pressed={shelf === s} disabled={busy} onClick={() => save({ shelf: s })}>{SHELF_LABEL[s]}</button>
              ))}
            </span>
          </dd>
        </div>
        {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <label className="cat-note">
        <span className="sr-only">A note</span>
        <textarea data-testid="thing-notes" rows={2} maxLength={1000} placeholder="Add a note, like where it would go" className="look-in" value={note}
                  onChange={(e) => { setNote(e.target.value); setSaved(false); }} />
      </label>
      {(note !== (notes ?? "") || saved) && (
        saved ? <p role="status" className="cat-saved">Saved.</p>
          : <button type="button" data-testid="thing-save-notes" className="cat-soft" disabled={busy} onClick={() => save({ notes: note })}>Save the note</button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  );
}
