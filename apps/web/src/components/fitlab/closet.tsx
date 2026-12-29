"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { checkColours } from "@/app/(app)/lookbook/fits/colour-actions";
import { saveFit } from "@/app/(app)/lookbook/fits/actions";
import { layOut, outfitFor, wear } from "@/lib/fitlab/board";
import type { Verdict } from "@/lib/fitlab/colour";
import type { BoardPiece } from "@/lib/fitlab/fits";

import { boardJpeg } from "./fit-image";
import { placedStyle } from "./fit-table";
import { PieceCut } from "./piece-cut";

// The closet (the approved mock, owner, Dec 29): your real pieces on the
// shelves and the rail. Tap one to put it on; tonight's fit below follows.

const name = (p: BoardPiece) => p.title ?? p.category;

function Hanger() {
  return (
    <svg className="closet-hook" viewBox="0 0 100 40" aria-hidden="true">
      <path d="M50 26V14Q50 4 57 5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M8 39Q50 12 92 39" fill="none" stroke="var(--closet-shelf)" strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}

function Item({ piece, on, tap }: { piece: BoardPiece; on: boolean; tap: () => void }) {
  return (
    <button type="button" data-testid="closet-piece" data-slot={piece.slot} aria-pressed={on} onClick={tap}
            aria-label={`${on ? "Take off" : "Put on"} ${name(piece)}${piece.status === "want" ? ", you want this" : ""}`} className="closet-item">
      <PieceCut piece={piece} />
      {piece.status === "want" && <em>Want</em>}
    </button>
  );
}

const SHELF = [
  { key: "hats", slots: ["head", "accessories"], add: "Add a hat" },
  { key: "rail", slots: ["outer", "top"], add: "Add a shirt" },
  { key: "jeans", slots: ["bottom"], add: "Add some jeans" },
  { key: "shoes", slots: ["shoes"], add: "Add some shoes" },
] as const;

const VERDICT: Record<Verdict, string> = { works: "Works", close: "Close", clashes: "Clashes" };

export function Closet({ pieces, day, title, wearing }: { pieces: BoardPiece[]; day: number; title: string; wearing: number | null }) {
  const router = useRouter();
  const [on, setOn] = useState<number[]>(() => {
    const today = outfitFor(pieces, day);
    const pick = pieces.find((p) => p.id === wearing);
    return pick && !today.includes(pick.id) ? wear(today, pick, pieces) : today;
  });
  const [verdict, setVerdict] = useState<{ key: string; verdict: Verdict; summary: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, run] = useTransition();
  const [doing, setDoing] = useState<"save" | "check" | null>(null);
  const worn = on.map((id) => pieces.find((p) => p.id === id)).filter((p): p is BoardPiece => !!p);
  const layout = layOut(worn);
  const key = [...on].sort((a, b) => a - b).join(",");
  const said = verdict?.key === key ? verdict : null;

  function act(what: "save" | "check", work: () => Promise<void>) {
    setDoing(what);
    setError(null);
    run(async () => {
      try {
        await work();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  const save = () => act("save", async () => {
    const res = await saveFit({ fitId: null, name: title, occasion: [], season: [], layout, background: "surface-2" });
    if (!res.ok) return setError(res.error);
    router.push(`/lookbook/fits/${res.fitId}`);
  });

  const check = () => act("check", async () => {
    const image = await boardJpeg(layout, pieces).catch(() => null);
    if (!image) return setError("Couldn't draw the fit to check it.");
    const res = await checkColours({ pieceIds: on, image });
    if (!res.ok) return setError(res.error);
    setVerdict({ key, verdict: res.check.verdict, summary: res.check.summary });
  });

  return (
    <>
      <div className="closet-shelves">
        {SHELF.map((s) => {
          const here = pieces.filter((p) => (s.slots as readonly string[]).includes(p.slot));
          const add = <Link href="/lookbook/rack?adding=1#link-form" className="closet-add">{s.add}</Link>;
          const item = (p: BoardPiece) => (
            <Item key={p.id} piece={p} on={on.includes(p.id)} tap={() => { setError(null); setOn((was) => wear(was, p, pieces)); }} />
          );
          return s.key === "rail" ? (
            <div key={s.key}>
              <div className="closet-rod" />
              <div className="closet-rail">
                {here.map((p) => <div key={p.id} className="closet-hung"><Hanger />{item(p)}</div>)}
                {here.length === 0 && <div className="closet-hung closet-bare"><Hanger />{add}</div>}
              </div>
            </div>
          ) : (
            <div key={s.key} className={`closet-shelf closet-${s.key}`}>{here.length ? here.map(item) : add}</div>
          );
        })}
      </div>

      <section id="tonight" className="tonight" aria-labelledby="tonight-h" aria-busy={busy}>
        <div className="tonight-fit" data-testid="tonight-fit">
          {layout.length === 0 ? <p>Tap a piece to put it on.</p> : layout.map((l, i) => (
            <span key={l.piece_id} className="tonight-piece" style={placedStyle(l)}><PieceCut piece={worn[i]} /></span>
          ))}
        </div>
        <div className="min-w-0">
          <h2 id="tonight-h">Tonight&rsquo;s fit</h2>
          {said && <b data-testid="tonight-verdict" className={`fit-said fit-${said.verdict}`}>{VERDICT[said.verdict]}</b>}
          {said ? <p className="tonight-line">{said.summary}</p> : worn.length > 0 && (
            <p className="tonight-line">
              {worn.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link href={`/lookbook/rack/${p.id}`}>{name(p)}</Link></span>)}
            </p>
          )}
          {worn.length > 0 && (
            <div className="look-acts">
              <button type="button" data-testid="tonight-save" className="look-go" disabled={busy} onClick={save}>
                {busy && doing === "save" ? "Saving" : "Save this fit"}
              </button>
              {worn.length > 1 && !said && (
                <button type="button" data-testid="tonight-check" className="look-soft" disabled={busy} onClick={check}>
                  {busy && doing === "check" ? "Looking" : "Do the colors work?"}
                </button>
              )}
            </div>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        </div>
      </section>
    </>
  );
}
