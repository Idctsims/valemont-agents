import type { Metadata } from "next";

import { ProfileForm } from "@/components/fitlab/profile-form";
import { Fold } from "@/components/ui/fold";
import { LookbookHeader } from "@/components/fitlab/lookbook-header";
import { requireOwner } from "@/lib/auth";
import { profileVersions } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";
import { heightLabel } from "@/lib/fitlab/profile";

export const metadata: Metadata = { title: "Size profile" };

// The size profile (Fit Lab Phase 6.1, db/096). Filled in by the owner; never
// inferred. Every save is a new version; earlier versions are listed
// read-only, because a saved fit keeps the sizes it was built under.

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
}

export default async function SizeProfilePage() {
  await requireOwner();
  const versions = await profileVersions(await showTests());
  const current = versions[0] ?? null;
  return (
    <>
      <LookbookHeader
        title="Size profile"
        summary={current
          ? `Version ${current.version}, saved ${when(current.created_at)}. Fit Lab only calls something "in your size" when it matches this.`
          : "Fill this in once. Fit Lab only calls something \"in your size\" when it matches it, and never guesses a size."}
      />
      <div className="mx-auto max-w-3xl">
        <ProfileForm current={current?.profile ?? null} version={current?.version ?? null}
                     savedAt={current ? when(current.created_at) : null} />
        {versions.length > 1 && (
          <div className="mt-10">
            <Fold label="Earlier versions" count={versions.length - 1}>
              <ul className="border-t border-border" data-testid="profile-versions">
                {versions.slice(1).map((v) => (
                  <li key={v.id} className="border-b border-border py-3 text-sm">
                    <span className="text-text">Version {v.version}</span>
                    <span className="text-text-muted">
                      {" "}saved {when(v.created_at)}: {heightLabel(v.profile.height_in)}, {v.profile.tops.letter}
                      {v.profile.tops.tall ? " tall" : ""}, {v.profile.waist}×{v.profile.inseam}, shoe {v.profile.shoe.size}
                    </span>
                  </li>
                ))}
              </ul>
            </Fold>
          </div>
        )}
      </div>
    </>
  );
}
