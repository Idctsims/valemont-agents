"use client";

import { useState, useTransition } from "react";

import { setArchived } from "@/app/(app)/lookbook/fits/actions";
import { button } from "@/components/ui/button";
import type { Background, Placed } from "@/lib/fitlab/board";
import type { BoardPiece } from "@/lib/fitlab/fits";

import { exportCompare, exportFit, shareOrDownload } from "./fit-image";

// A saved fit's buttons (6.3): export the shown version as an image (beside
// its inspo too, db/107), and archive or restore the fit (never deleted).

export function FitControls({ fitId, name, archived, layout, pieces, background, inspoUrl = null }: {
  fitId: number; name: string; archived: boolean; layout: Placed[]; pieces: BoardPiece[]; background: Background;
  inspoUrl?: string | null;
}) {
  const [busy, run] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const exportImage = (withInspo: boolean) => run(async () => {
    setError(null);
    try {
      const blob = withInspo && inspoUrl ? await exportCompare(inspoUrl, layout, pieces, background) : await exportFit(layout, pieces, background);
      await shareOrDownload(blob, name);
    } catch (e) {
      setError((e as Error).message || "Couldn't make the image.");
    }
  });
  return (
    <div className="flex flex-col gap-2" aria-busy={busy}>
      <div className="flex flex-wrap gap-2">
        <button type="button" data-testid="fit-export" className={button.secondary} disabled={busy} onClick={() => exportImage(false)}>
          Export image
        </button>
        {inspoUrl && (
          <button type="button" data-testid="fit-export-compare" className={button.secondary} disabled={busy} onClick={() => exportImage(true)}>
            Export beside the inspo
          </button>
        )}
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
