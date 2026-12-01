"use client";

import { useState, useTransition } from "react";

import { setArchived } from "@/app/(app)/lookbook/fits/actions";
import { button } from "@/components/ui/button";
import type { Background, Placed } from "@/lib/fitlab/board";
import type { BoardPiece } from "@/lib/fitlab/fits";

import { exportFit, shareOrDownload } from "./fit-image";

// A saved fit's buttons (6.3): export the shown version as an image, and
// archive or restore the fit (never deleted).

export function FitControls({ fitId, name, archived, layout, pieces, background }: {
  fitId: number; name: string; archived: boolean; layout: Placed[]; pieces: BoardPiece[]; background: Background;
}) {
  const [busy, run] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2" aria-busy={busy}>
      <div className="flex flex-wrap gap-2">
        <button type="button" data-testid="fit-export" className={button.secondary} disabled={busy}
                onClick={() => run(async () => {
                  setError(null);
                  try {
                    await shareOrDownload(await exportFit(layout, pieces, background), name);
                  } catch (e) {
                    setError((e as Error).message || "Couldn't make the image.");
                  }
                })}>
          Export image
        </button>
        <button type="button" data-testid="fit-archive" className={button.ghost} disabled={busy}
                onClick={() => run(async () => {
                  const res = await setArchived({ fitId, archived: !archived });
                  setError(res.ok ? null : res.error);
                })}>
          {archived ? "Restore" : "Archive"}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
