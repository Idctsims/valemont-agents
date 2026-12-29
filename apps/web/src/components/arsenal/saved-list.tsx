"use client";

import { useState, useTransition } from "react";

import { Star } from "@phosphor-icons/react";

import { setSaved } from "@/app/(app)/arsenal/actions";
import { PackCard } from "@/components/arsenal/pack-card";
import { CheckTag, RefCardBody, RoomPill, TestTag } from "@/components/arsenal/ref-card";
import { UnverifiedReason } from "@/components/arsenal/unverified-reason";
import type { SavedItem } from "@/lib/arsenal/saved";
import { fromScreening, keptCount, listWithHeld, savedKey } from "@/lib/arsenal/saved-view";
import {
  backFlag, CATEGORIES, CATEGORY_LABEL, checkTagKind, ROOM_LABEL, ROOMS, type Category, type Room,
} from "@/lib/arsenal/types";

// The binder, My Arsenal (Chat 5 Phase 2; docs/arsenal.md §9.4): every saved reference
// and Power Word, newest first, each with its verification tag. A saved Arm
// Me card says "Checking" until the verifier settles it, then Checked,
// Corrected, or Unverified with its reason (a held outcome conflict reads
// as Unverified, with the outcome reason). Filter by room and by category
// (a category filter shows references only: words have none), and by where
// it came from: "From what you watched" keeps the cards drafted from a
// finished title (db/062). The star takes a card out and leaves its
// empty slot with Undo, so a slip costs
// one tap.

const key = savedKey;

export function SavedList({ items }: { items: SavedItem[] }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  const [screening, setScreening] = useState(false);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  // An unsaved item leaves the server's list at the next render (the action
  // refreshes), so the list keeps it here: its "Removed · Undo" line stays.
  const [held, setHeld] = useState<Map<string, SavedItem>>(new Map());
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle(item: SavedItem, save: boolean) {
    if (!save) setHeld((h) => new Map(h).set(key(item), item));
    start(async () => {
      setRemoved((r) => {
        const next = new Set(r);
        if (save) next.delete(key(item));
        else next.add(key(item));
        return next;
      });
      try {
        const res = await setSaved(item.kind === "ref" ? { refId: item.id, saved: save } : { wordId: item.id, saved: save });
        setError(res.ok ? null : res.error);
        if (!res.ok) {
          setRemoved((r) => {
            const next = new Set(r);
            if (save) next.add(key(item));
            else next.delete(key(item));
            return next;
          });
        }
      } catch {
        setError("That didn't save. Check the connection and try again.");
      }
    });
  }

  const all = listWithHeld(items, held);
  const shown = all.filter((i) => (!room || i.room === room) && (!category || (i.kind === "ref" && i.category === category))
    && (!screening || fromScreening(i)));
  const kept = keptCount(all, removed);
  const films = all.some(fromScreening);
  return (
    <div data-testid="saved-list" aria-busy={busy} className="binder">
      {all.length > 0 && (
        <>
          <div role="radiogroup" aria-label="Room" className="ars-tabs">
            <button type="button" role="radio" aria-checked={room === null} data-testid="saved-filter-room-all" onClick={() => setRoom(null)}>Everything</button>
            {ROOMS.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={room === r} data-testid={`saved-filter-room-${r}`}
                      onClick={() => setRoom(room === r ? null : r)}>{ROOM_LABEL[r]}</button>
            ))}
          </div>
          <div className="binder-more">
            <p data-testid="saved-count">{kept} {kept === 1 ? "card" : "cards"}</p>
            <select aria-label="Subject" data-testid="saved-filter-category" value={category ?? ""}
                    onChange={(e) => setCategory((e.target.value || null) as Category | null)}>
              <option value="">Any subject</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </select>
            {films && (
              <button type="button" aria-pressed={screening} data-testid="saved-filter-from-screening" onClick={() => setScreening(!screening)}>
                From what you watched
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert" data-testid="saved-error" className="ars-note text-danger">{error}</p>}

      {all.length === 0 ? (
        <p data-testid="saved-empty" className="ars-note">Your binder is empty. Star a card in today’s pack and it lands here.</p>
      ) : shown.length === 0 ? (
        <p data-testid="saved-none" className="ars-note">No cards like that yet.</p>
      ) : (
        <ol className="pc-grid">
          {shown.map((i) => removed.has(key(i)) ? (
            <li key={key(i)} data-testid="saved-removed" data-kind={i.kind} data-id={i.id} className="pc-slot">
              <span>Removed {i.kind === "ref" ? i.title : i.lemma}</span>
              <button type="button" data-testid="saved-undo" onClick={() => toggle(i, true)}>Undo</button>
            </li>
          ) : <SavedCard key={key(i)} item={i} onDrop={() => toggle(i, false)} />)}
        </ol>
      )}
    </div>
  );
}

function SavedCard({ item: i, onDrop }: { item: SavedItem; onDrop: () => void }) {
  const tag = checkTagKind(i.kind === "ref"
    ? { verification: i.verification, status: i.status, saved: true, held: i.held }
    : { verification: i.verification });
  const name = i.kind === "ref" ? i.title : i.lemma;
  return (
    <PackCard data-testid="saved-item" data-kind={i.kind} data-id={i.id} flag={backFlag(tag)}
              face={i.kind === "ref"
                ? { kind: "ref", id: i.id, title: i.title, work: i.sourceWork, line: i.deployLine, meaning: i.meaning, room: i.room }
                : { kind: "word", lemma: i.lemma, say: i.pronunciation, line: i.sentence, meaning: i.meaning, room: i.room }}
              star={
                <button type="button" data-testid="saved-unsave" aria-label={`Take ${name} out of your binder`} onClick={onDrop} className="pc-star" aria-pressed>
                  <Star size={22} weight="fill" aria-hidden />
                </button>
              }>
      {i.kind === "ref" ? (
        <RefCardBody c={{
          category: i.category, title: i.title, sourceWork: i.sourceWork, origin: i.origin, quote: i.quote,
          quoteBy: i.quoteBy, meaning: i.meaning, deployLine: i.deployLine, room: i.room, sourceUrl: i.sourceUrl,
          tag, tagNote: i.held ? i.heldNote : i.verificationNote, isTest: i.isTest, fromTitle: i.fromTitle,
        }} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <CheckTag kind={tag} note={i.verificationNote} />
            {i.isTest && <TestTag />}
          </div>
          <h3 data-testid="card-title" className="mt-2 font-display text-3xl leading-tight text-text">{i.lemma}</h3>
          {i.pronunciation && <p className="mt-1 text-text-muted">{i.pronunciation}</p>}
          <p className="mt-3 text-text text-pretty">{i.meaning}</p>
          <p className="mt-4 font-display text-2xl leading-snug text-text text-pretty">{i.sentence}</p>
          <div className="mt-4"><RoomPill room={i.room} /></div>
          {i.verification === "unverified" && <UnverifiedReason note={i.verificationNote} />}
        </>
      )}
    </PackCard>
  );
}
