"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { editPiece } from "@/app/(app)/lookbook/rack/actions";

// What you can do with a piece: wear it or let it go when it's yours, shop it
// or say you got it when it isn't. Letting go puts it away; nothing is deleted.

export function PieceStatus({ id, status, url, shop }: { id: number; status: string; url: string | null; shop: string | null }) {
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [got, setGot] = useState(false);

  function to(next: "want" | "owned" | "archived") {
    start(async () => {
      const res = await editPiece({ id, status: next });
      setError(res.ok ? null : res.error);
      setGot(res.ok && next === "owned");
    });
  }
  const shopIt = (cls: string) => url && (
    <a href={url} target="_blank" rel="noopener noreferrer" data-testid="piece-link" className={cls}>{shop ? `Go to ${shop}` : "Open the shop"}</a>
  );
  const act = (next: "want" | "owned" | "archived", label: string, cls = "look-soft") => (
    <button type="button" data-testid={`piece-status-${next}`} className={cls} disabled={busy} onClick={() => to(next)}>{label}</button>
  );

  return (
    <div className="piece-acts" aria-busy={busy}>
      {got && <p role="status">It&apos;s yours now.</p>}
      <div className="look-acts">
        {status === "owned" ? (
          <>
            <Link href={`/lookbook?wear=${id}#tonight`} data-testid="piece-wear" className="look-go">Wear it</Link>
            {act("archived", "Let it go")}
            {shopIt("look-soft")}
          </>
        ) : status === "archived" ? (
          <>{act("owned", "It's back in the closet", "look-go")}{act("want", "I want it again")}</>
        ) : (
          <>{shopIt("look-go")}{act("owned", "I got it", url ? "look-soft" : "look-go")}{act("archived", "Not anymore")}</>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
