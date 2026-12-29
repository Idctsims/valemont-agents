"use client";

import { useRef, useState } from "react";

import { X } from "@phosphor-icons/react";

import { refPic, under, wordLines } from "@/lib/arsenal/pack";
import { ROOM_LABEL, type Room } from "@/lib/arsenal/types";

// One card (the approved daily pack mock, owner, Dec 29). The front is the
// picture and the name; turn it over for the line to say. The star keeps it
// in the binder, and "The story" opens everything behind it: where it comes
// from, the quote, its source, and your take on it.

export type CardFace =
  | { kind: "ref"; id: number; title: string; work: string; line: string; meaning: string; room: Room }
  | { kind: "word"; lemma: string; say: string | null; line: string; meaning: string; room: Room };

export function PackCard({ face, flag, star, children, className = "", inert, style, ...rest }: {
  face: CardFace;
  /** Said on the back when a card is not a checked one. */
  flag?: string | null;
  star: React.ReactNode;
  /** Everything behind the card, in its sheet. */
  children: React.ReactNode;
} & React.LiHTMLAttributes<HTMLLIElement> & { [k: `data-${string}`]: unknown }) {
  const [over, setOver] = useState(false);
  const [bare, setBare] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const word = face.kind === "word";
  const name = word ? face.lemma : face.title;
  const small = word ? face.say : under(face.title, face.work);
  return (
    <li {...rest} data-over={over} inert={inert} style={style} className={`pc pc-${face.room} ${word ? "pc-word" : ""} ${className}`}>
      <div className="pc-in">
        <button type="button" data-testid="pack-front" inert={over} aria-label={`${name}. Turn over`} onClick={() => setOver(true)}
                className={`pc-side pc-front ${bare ? "pc-bare" : ""}`}>
          {face.kind === "word" ? (
            <span className="pc-lemma font-display">{wordLines(face.lemma).map((l, i) => <span key={i}>{l}</span>)}</span>
          ) : !bare && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={refPic(face.id)} alt="" loading="lazy" onError={() => setBare(true)}
                 ref={(el) => { if (el?.complete && !el.naturalWidth) setBare(true); }} />
          )}
          <span className="pc-room">{word ? "Word" : ROOM_LABEL[face.room]}</span>
          <span className="pc-name">
            <b className="font-display">{word ? "Today’s word" : name}</b>
            {small && <small>{small}</small>}
          </span>
        </button>
        <div inert={!over} className="pc-side pc-back">
          <button type="button" className="pc-turn" aria-label={`${name}. Turn back`} onClick={() => setOver(false)} />
          <p className="pc-who">{name}</p>
          <p className={`pc-line font-display ${face.line.length > 105 ? "pc-long" : ""}`}>“{face.line.replace(/^[“"]|[”"]$/g, "")}”</p>
          <p className="pc-means">{face.meaning}</p>
          {flag && <p className="pc-flag">{flag}</p>}
          <div className="pc-acts">
            <button type="button" data-testid="card-story" onClick={() => sheet.current?.showModal()}>The story</button>
            {star}
          </div>
        </div>
      </div>
      <dialog ref={sheet} aria-label={name} className="ars-sheet" onClick={(e) => { if (e.target === sheet.current) sheet.current?.close(); }}>
        <div className="ars-paper ars-sheet-in">
          <button type="button" className="ars-x" data-testid="card-story-close" aria-label="Close" onClick={() => sheet.current?.close()}>
            <X size={22} aria-hidden />
          </button>
          {children}
        </div>
      </dialog>
    </li>
  );
}
