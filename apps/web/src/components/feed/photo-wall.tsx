"use client";

import { EyeSlash, Heart, X } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { tileSizes, whenWords, type FeedStory, type Pillar } from "@/lib/feed/types";
import { storyPic } from "@/lib/pictures/find";

import { sendOpen, useReactions } from "./use-reactions";

// The photo wall (the approved mock, owner, Dec 29): stories as pictures, the
// lead one biggest. Tap one and it fills the screen; tap or swipe for the
// next. A publisher that shares no picture gets its colour and its headline.

type Told = { story: FeedStory; line: string };
/** A colour of its own, for a story with no picture. */
const hue = (id: number) => `hue-${id % 7}`;

export function PhotoWall({
  stories, pillar, now, testId, name, more,
}: {
  stories: FeedStory[];
  pillar: Pillar;
  now: number;
  testId: string;
  name: string;
  more: string | null;
}) {
  const { list, saving, error, react, toastView } = useReactions(stories, pillar);
  const [openId, setOpenId] = useState<number | null>(null);
  const told: Told[] = list.map((story) => ({ story, line: `${story.sourceName}, ${whenWords(story.publishedAt, story.publishedPrecision, now)}` }));
  const sizes = tileSizes(list);
  const at = openId === END ? told.length : told.findIndex((t) => t.story.id === openId);

  return (
    <div aria-busy={saving} data-testid={testId}>
      {error && <p role="alert" data-testid="feed-error" className="mb-3 text-sm text-danger">{error}</p>}
      <ul className="photos">
        {told.map((t, i) => (
          <li key={t.story.id} data-testid="feed-card" data-story={t.story.id} data-loved={t.story.loved || undefined} className={`photo photo-${sizes[i]} ${hue(t.story.id)}`}>
            <button type="button" data-testid="photo-open" onClick={() => setOpenId(t.story.id)}>
              <Picture id={t.story.id} wide={sizes[i] !== "small"} eager={i < 3} />
              {t.story.loved && <Heart size={20} weight="fill" aria-label="Loved" className="photo-heart" />}
              <span className="photo-words">
                <span data-testid="feed-meta" className="photo-line">
                  {t.story.sourceName}
                  {t.story.isTest && <span data-testid="feed-test"> test</span>}
                </span>
                <span className="photo-title font-display">{t.story.title}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="sr-only">{saving ? "Saving" : ""}</p>
      {openId !== null && at >= 0 && (
        <Reader
          told={told}
          at={at}
          name={name}
          more={more}
          onGo={(i) => setOpenId(i >= told.length ? END : told[Math.max(0, i)].story.id)}
          onClose={() => setOpenId(null)}
          toast={toastView}
          onOpen={(s) => sendOpen(s.id, pillar)}
          onReact={(s, r) => {
            if (r === "not_interested") setOpenId(told[at + 1]?.story.id ?? END);
            react(s, r);
          }}
        />
      )}
      {openId === null && toastView}
    </div>
  );
}

/** The reader's last page. */
const END = -1;

/** A story's picture over its colour: shown once it has arrived, gone if it can't. */
export function Picture({ id, wide = false, eager = false, src }: { id: number; wide?: boolean; eager?: boolean; src?: string }) {
  const [state, setState] = useState<"wait" | "on" | "off">("wait");
  const seen = useRef<HTMLImageElement>(null);
  useEffect(() => {
    // A picture already in the browser's cache can finish before React listens.
    const el = seen.current;
    if (el?.complete) setState(el.naturalWidth > 1 ? "on" : "off");
  }, []);
  if (state === "off") return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={seen}
      src={src ?? storyPic(id, wide ? 960 : 480)}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      draggable={false}
      onLoad={() => setState("on")}
      onError={() => setState("off")}
      className={`photo-img ${state === "on" ? "photo-on" : ""}`}
    />
  );
}

const SWIPE_PX = 48;

function Reader({
  told, at, name, more, toast, onGo, onClose, onOpen, onReact,
}: {
  told: Told[];
  at: number;
  name: string;
  more: string | null;
  /** Undo, shown over the reader: a modal dialog covers the page under it. */
  toast: React.ReactNode;
  onGo: (i: number) => void;
  onClose: () => void;
  onOpen: (s: FeedStory) => void;
  onReact: (s: FeedStory, r: "love" | "not_interested") => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const t = told[at];

  useEffect(() => {
    const el = box.current;
    el?.showModal();
    el?.focus();
    return () => el?.close();
  }, []);

  return (
    <dialog
      ref={box}
      tabIndex={-1}
      aria-label={name}
      data-testid="reader"
      className={`reader ${hue(t?.story.id ?? 0)}`}
      // Closed by Escape: a remount in development closes and reopens it.
      onClose={() => { if (!box.current?.open) onClose(); }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") onGo(at + 1);
        if (e.key === "ArrowLeft") onGo(at - 1);
      }}
      onPointerDown={(e) => { from.current = { x: e.clientX, y: e.clientY }; }}
      onPointerUp={(e) => {
        const d = from.current;
        from.current = null;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(e.clientY - d.y)) onGo(at + (dx < 0 ? 1 : -1));
      }}
    >
      <div aria-hidden className="reader-bars">
        {told.map((x, i) => <i key={x.story.id} className={i <= at ? "on" : ""} />)}
      </div>
      <div className="reader-top">
        <span>{name}</span>
        <button type="button" aria-label="Close" onClick={onClose}><X size={20} /></button>
      </div>
      {t ? (
        <>
          <div className="reader-photo"><Picture key={t.story.id} id={t.story.id} wide eager /></div>
          {told[at + 1] && <span hidden><Picture key={`next-${told[at + 1].story.id}`} id={told[at + 1].story.id} wide eager /></span>}
          <button type="button" className="reader-back" aria-label="Previous story" onClick={() => onGo(at - 1)} />
          <button type="button" className="reader-next" aria-label="Next story" data-testid="reader-next" onClick={() => onGo(at + 1)} />
          <div className="reader-words" key={`w-${t.story.id}`}>
            <p className="text-sm" data-testid="reader-meta">{t.line}</p>
            <h2 className="font-display" data-testid="reader-title">{t.story.title}</h2>
            {t.story.summary && <p data-testid="feed-summary" className="reader-summary">{t.story.summary}</p>}
            {t.story.whyItMatters && <p data-testid="feed-why" className="reader-why">{t.story.whyItMatters}</p>}
            {t.story.outlets.length > 0 && (
              <p data-testid="feed-outlets" className="reader-also">
                Also in{" "}
                {t.story.outlets.slice(0, 3).map((o, i) => (
                  <span key={o.name}>{i > 0 && ", "}<a href={o.url} target="_blank" rel="noopener noreferrer" onClick={() => onOpen(t.story)}>{o.name}</a></span>
                ))}
              </p>
            )}
            <div className="reader-acts">
              <button type="button" data-testid="react-not-interested" aria-label="Not interested" onClick={() => onReact(t.story, "not_interested")}><EyeSlash size={23} weight="fill" /></button>
              <a data-testid="feed-link" href={t.story.url} target="_blank" rel="noopener noreferrer" draggable={false} onClick={() => onOpen(t.story)}>Read it</a>
              <button type="button" data-testid="react-love" aria-pressed={t.story.loved} aria-label={t.story.loved ? "Loved. Tap to take it back" : "Love"} onClick={() => onReact(t.story, "love")}><Heart size={23} weight="fill" /></button>
            </div>
          </div>
        </>
      ) : (
        <div className="reader-words reader-end" data-testid="reader-end">
          <h2 className="font-display">That&apos;s all of it</h2>
          <div className="reader-acts">
            <button type="button" className="reader-wide" onClick={onClose}>Back to the wall</button>
            {more && <Link href={more}>More stories</Link>}
          </div>
        </div>
      )}
      {toast}
    </dialog>
  );
}
