import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import type { Theme } from "@/lib/theme";

import {
  ColumnBoardPhone,
  ColumnDesktop,
  DesktopFrame,
  ExtractorDesktop,
  ExtractorPhone,
  FitsPhone,
  PhoneFrame,
  RackPhone,
  TableBoardPhone,
  TableDesktop,
} from "./fitlab-samples";

// Owner-only like every (app) route, and never on production (below). Low-fidelity mockups for the owner's
// pick (docs/fitlab_plan.md §7): Fit Lab option A (the column) and option B
// (the table), and the Inspo Extractor. Test data only; nothing is fetched.

export const metadata: Metadata = { title: "Fit Lab mockups" };

function Option({ id, title, summary, children }: { id: string; title: string; summary: string; children: React.ReactNode }) {
  return (
    <section id={id} data-testid={`fitlab-${id}`} className="flex flex-col gap-6 border-t rule-wood pt-8">
      <div className="max-w-2xl">
        <h2 className="font-display text-4xl text-text">{title}</h2>
        <p className="mt-2 text-base text-text-muted">{summary}</p>
      </div>
      {children}
    </section>
  );
}

function Themed({ theme, children }: { theme: Theme; children: React.ReactNode }) {
  return (
    <div data-theme={theme} className="flex min-w-0 flex-col gap-6 rounded-card border border-border bg-bg p-4 sm:p-6">
      <p className="label-mono text-text-muted">{theme === "night" ? "Night" : "Day"}</p>
      {children}
    </div>
  );
}

function BothThemes({ children }: { children: (theme: Theme) => React.ReactNode }) {
  return (
    <div className="grid gap-6">
      {(["night", "day"] as const).map((t) => (
        <Themed key={t} theme={t}>
          {children(t)}
        </Themed>
      ))}
    </div>
  );
}

export default function FitLabMockups() {
  // Preview and local only (owner, 2026-11-30): production never serves the
  // mockups, even after a merge. VERCEL_ENV is read per request (the page is
  // dynamic, under the owner check).
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <>
      <PageHeader
        label="Design · Fit Lab"
        title="Fit Lab and Inspo"
        summary="Two ways to lay out Fit Lab, and one for the Inspo Extractor, on the phone and the desktop, in both themes. Pick A or B for Fit Lab. Garments are drawn shapes standing in for the cut-out product photos."
      />

      <div className="flex flex-col gap-12">
        <Option
          id="a"
          title="A. The column"
          summary="The Board stands the fit up head to shoe, each slot sized to the frame: shoulders widest, a clean line down to the shoe. The Rack is a drawer you pull up with your thumb. Empty slots ask for a piece; the designer fills them."
        >
          <BothThemes>
            {() => (
              <>
                <div className="flex flex-wrap gap-6">
                  <PhoneFrame label="Phone, Board">
                    <ColumnBoardPhone />
                  </PhoneFrame>
                  <PhoneFrame label="Phone, Rack">
                    <RackPhone />
                  </PhoneFrame>
                  <PhoneFrame label="Phone, Fits">
                    <FitsPhone />
                  </PhoneFrame>
                </div>
                <DesktopFrame label="Desktop: Rack, Board, designer; Fits below">
                  <ColumnDesktop />
                </DesktopFrame>
              </>
            )}
          </BothThemes>
        </Option>

        <Option
          id="b"
          title="B. The table"
          summary="A flat lay: pieces dropped anywhere on the table at a slight turn, like clothes laid out before getting dressed. No slots on screen; each piece's slot is a tag. Freer, but the proportions of the fit on a tall frame don't show."
        >
          <BothThemes>
            {() => (
              <>
                <div className="flex flex-wrap gap-6">
                  <PhoneFrame label="Phone, Board">
                    <TableBoardPhone />
                  </PhoneFrame>
                </div>
                <DesktopFrame label="Desktop: the table, pieces and designer beside it">
                  <TableDesktop />
                </DesktopFrame>
              </>
            )}
          </BothThemes>
        </Option>

        <Option
          id="extractor"
          title="Inspo Extractor"
          summary="Each item found gets a box and a chip. Tap one to search: the exact match lane and the similar lane. Clothing is checked against your sizes, and only a confirmed miss is hidden. Things that aren't clothing save to Spaces or Gear."
        >
          <BothThemes>
            {() => (
              <>
                <div className="flex flex-wrap gap-6">
                  <PhoneFrame label="Phone, a fit screenshot">
                    <ExtractorPhone />
                  </PhoneFrame>
                </div>
                <DesktopFrame label="Desktop: a fit, then a room">
                  <ExtractorDesktop />
                </DesktopFrame>
              </>
            )}
          </BothThemes>
        </Option>
      </div>
    </>
  );
}
