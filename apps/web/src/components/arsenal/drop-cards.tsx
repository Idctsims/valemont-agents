"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";

import { Brain, EyeSlash, Heart } from "@phosphor-icons/react";

import { reactToRef, reactToWord } from "@/app/(app)/arsenal/actions";
import { PackCard } from "@/components/arsenal/pack-card";
import { RefCardBody, RoomPill, TestTag } from "@/components/arsenal/ref-card";
import { SaveButton } from "@/components/arsenal/save-button";
import { Fold } from "@/components/ui/fold";
import type { ActionResult } from "@/lib/action-result";
import { PACK_COOKIE } from "@/lib/arsenal/pack";
import { checkTagKind, type Ref, type RefReaction, type Word } from "@/lib/arsenal/types";

// Today's pack (db/054; the approved mock, owner, Dec 29): a foil pack you
// rip open, then the three references and the day's word, one card at a time
// on a phone and side by side on a desk. A pack stays open for the day.
// Love / Not for me / Already know it sit in each card's story; the pressed
// one again takes it back. "Already know it" takes the card out of the pack
// and into the "Already known" fold, with Undo. Optimistic; the server
// render that follows each action replaces it.

type Target = { kind: "ref" | "word"; id: number };
type Reactions = Record<string, RefReaction | null>;
const key = (t: Target) => `${t.kind}:${t.id}`;

const DAY = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

export function DropCards({ dropId, date, word, refs, opened }: { dropId: number; date: string; word: Word; refs: Ref[]; opened: boolean }) {
  const initial: Reactions = Object.fromEntries([
    [key({ kind: "word", id: word.id }), word.reaction],
    ...refs.map((r) => [key({ kind: "ref", id: r.id }), r.reaction]),
  ]);
  const [reactions, set] = useOptimistic(initial, (cur: Reactions, c: { k: string; r: RefReaction | null }) => ({ ...cur, [c.k]: c.r }));
  const [saving, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(opened);
  const [ripping, setRipping] = useState(false);
  const [at, setAt] = useState(0);
  const touch = useRef<number | null>(null);

  function rip() {
    document.cookie = `${PACK_COOKIE}=${dropId}; path=/arsenal; max-age=172800; samesite=lax`;
    setRipping(true);
    setTimeout(() => setOpen(true), 420);
  }

  function react(t: Target, r: RefReaction | null) {
    start(async () => {
      set({ k: key(t), r });
      try {
        const res: ActionResult = t.kind === "ref"
          ? await reactToRef({ refId: t.id, reaction: r ?? "none" })
          : await reactToWord({ wordId: t.id, reaction: r ?? "none" });
        setError(res.ok ? null : res.error);
      } catch {
        setError("That didn't save. Check the connection and try again.");
      }
    });
  }

  const wordKey = key({ kind: "word", id: word.id });
  const wordKnown = reactions[wordKey] === "known";
  const known = refs.filter((r) => reactions[key({ kind: "ref", id: r.id })] === "known");
  const shown = refs.filter((r) => !known.includes(r));
  const total = shown.length + (wordKnown ? 0 : 1);
  const ix = Math.min(at, Math.max(0, total - 1));
  const place = (i: number) => ({
    className: i === ix ? "pc-cur" : i < ix ? "pc-gone" : "pc-under",
    style: { "--i": i - ix, "--n": i } as React.CSSProperties,
    "data-current": i === ix,
  });

  return (
    <div aria-busy={saving} data-testid="arsenal-drop">
      {!open ? (
        <>
          <button type="button" data-testid="pack-rip" onClick={rip} disabled={ripping} aria-label="Open today’s pack"
                  className={`foil ${ripping ? "foil-rip" : ""}`}>
            <i aria-hidden className="foil-tear" />
            <span className="foil-body">
              <b className="font-display">V</b>
              <strong className="font-display">The Arsenal</strong>
              <span>{DAY.format(new Date(`${date}T00:00:00Z`))}</span>
              <em>{total} cards inside</em>
            </span>
          </button>
          <p className="foil-tip">Tap to rip it open</p>
        </>
      ) : total === 0 ? (
        <p className="ars-note">You knew all of these. A new pack lands at 5:30 tomorrow morning.</p>
      ) : (
        <>
          <ol data-testid="arsenal-cards" className="pc-fan"
              onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
              onTouchEnd={(e) => {
                const dx = e.changedTouches[0].clientX - (touch.current ?? e.changedTouches[0].clientX);
                if (Math.abs(dx) > 50) setAt(Math.max(0, Math.min(total - 1, ix + (dx < 0 ? 1 : -1))));
              }}>
            {shown.map((r, i) => (
              <PackCard key={r.id} data-testid="arsenal-card" data-ref-id={r.id} data-category={r.category} {...place(i)}
                        face={{ kind: "ref", id: r.id, title: r.title, work: r.sourceWork, line: r.deployLine, meaning: r.meaning, room: r.room }}
                        star={<SaveButton refId={r.id} saved={r.saved} label={r.title} />}>
                <RefCardBody c={{
                  category: r.category, title: r.title, sourceWork: r.sourceWork, origin: r.origin, quote: r.quote,
                  quoteBy: r.quoteBy, meaning: r.meaning, deployLine: r.deployLine, room: r.room, sourceUrl: r.sourceUrl,
                  tag: checkTagKind({ verification: r.verification }), tagNote: r.verificationNote, isTest: r.isTest,
                  fromTitle: r.fromTitle,
                }}>
                  <ReactionButtons label={r.title} testPrefix="card" current={reactions[key({ kind: "ref", id: r.id })] ?? null}
                                   onReact={(x) => react({ kind: "ref", id: r.id }, x)} />
                </RefCardBody>
              </PackCard>
            ))}
            {!wordKnown && (
              <PackCard key="word" data-testid="power-word" aria-label="Power Word" {...place(shown.length)}
                        face={{ kind: "word", lemma: word.lemma, say: word.pronunciation, line: word.sentence, meaning: word.meaning, room: word.room }}
                        star={<SaveButton wordId={word.id} saved={word.saved} label={word.lemma} testId="word-save" />}>
                <h2 data-testid="power-word-lemma" className="font-display text-4xl leading-none text-text">{word.lemma}</h2>
                {word.pronunciation && <p data-testid="power-word-ipa" className="mt-2 text-text-muted">{word.pronunciation}</p>}
                <p className="mt-4 text-lg text-text text-pretty">{word.meaning}</p>
                <p data-testid="power-word-sentence" className="mt-4 font-display text-2xl leading-snug text-text text-pretty">{word.sentence}</p>
                {word.etymology && (
                  <p data-testid="power-word-etymology" className="mt-4 text-sm text-text-muted text-pretty">
                    {word.etymology}
                    {word.etymologyUrl && (
                      <a href={word.etymologyUrl} target="_blank" rel="noopener noreferrer"
                         className="ml-1 underline decoration-border underline-offset-4 hover:text-text">Wiktionary</a>
                    )}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <RoomPill room={word.room} />
                  {word.isTest && <TestTag />}
                </div>
                <ReactionButtons label={word.lemma} testPrefix="word" current={reactions[wordKey] ?? null}
                                 onReact={(r) => react({ kind: "word", id: word.id }, r)} />
              </PackCard>
            )}
          </ol>
          <div className="pc-steps">
            <button type="button" data-testid="pack-back" disabled={ix === 0} onClick={() => setAt(ix - 1)}>Back</button>
            <span>{ix + 1} of {total}</span>
            <button type="button" data-testid="pack-next" disabled={ix >= total - 1} onClick={() => setAt(ix + 1)}>Next card</button>
          </div>
        </>
      )}

      {saving && <p role="status" className="sr-only">Saving</p>}
      {error && <p role="alert" data-testid="arsenal-error" className="ars-note text-danger">{error}</p>}
      {(known.length > 0 || wordKnown) && (
        <div className="ars-folds">
          <Fold label="Already known" count={known.length + (wordKnown ? 1 : 0)} testId="arsenal-known">
            {wordKnown && <Known testId="known-word" name={word.lemma} onUndo={() => react({ kind: "word", id: word.id }, null)} />}
            {known.map((r) => <Known key={r.id} testId="known-ref" name={r.title} onUndo={() => react({ kind: "ref", id: r.id }, null)} />)}
          </Fold>
        </div>
      )}
    </div>
  );
}

function Known({ testId, name, onUndo }: { testId: string; name: string; onUndo: () => void }) {
  return (
    <li data-testid={testId} className="flex items-center justify-between gap-3 border-b border-border py-2">
      <span className="min-w-0 truncate text-text">{name}</span>
      <button type="button" data-testid="known-undo" onClick={onUndo} className="tap rounded-pill px-3 text-accent hover:bg-surface-2">Undo</button>
    </li>
  );
}

// `label` is the accessible name; `short` is the visible one under the icon,
// and each name contains its label (voice control matches what it sees).
const BUTTONS: { r: RefReaction; label: string; short: string; Icon: typeof Heart }[] = [
  { r: "love", label: "Love", short: "Love", Icon: Heart },
  { r: "not_interested", label: "Not for me", short: "Not for me", Icon: EyeSlash },
  { r: "known", label: "Already know it", short: "Know it", Icon: Brain },
];

function ReactionButtons({ label, testPrefix, current, onReact }: {
  label: string; testPrefix: string; current: RefReaction | null; onReact: (r: RefReaction | null) => void;
}) {
  return (
    <div role="group" aria-label={`Your take on ${label}`} data-testid={`${testPrefix}-reactions`}
         data-reaction={current ?? "none"} className="ars-takes">
      {BUTTONS.map(({ r, label: l, short, Icon }) => {
        const on = current === r;
        return (
          <button key={r} type="button" data-testid={`${testPrefix}-${r.replace("_", "-")}`} aria-label={l} title={l}
                  aria-pressed={on} onClick={() => onReact(on ? null : r)}>
            <Icon size={20} weight={on ? "fill" : "regular"} aria-hidden />
            <span aria-hidden>{short}</span>
          </button>
        );
      })}
    </div>
  );
}
