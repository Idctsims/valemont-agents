import type { Metadata } from "next";

import { SizesView } from "@/components/fitlab/sizes-view";
import { Fold } from "@/components/ui/fold";
import { requireOwner } from "@/lib/auth";
import { profileVersions } from "@/lib/fitlab/data";
import { showTests } from "@/lib/fitlab/marker";
import { sizeText } from "@/lib/fitlab/size-fields";

export const metadata: Metadata = { title: "Your sizes" };

// Your sizes (db/096). Filled in by the owner, never inferred. Every save is a
// new version; earlier ones stay readable, because a fit keeps the sizes it
// was built under.

const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

export default async function SizesPage() {
  await requireOwner();
  const versions = await profileVersions(await showTests());
  return (
    <div className="catalog">
      <SizesView current={versions[0]?.profile ?? null} />
      {versions.length > 1 && (
        <div className="mt-10">
          <Fold label="Earlier sizes" count={versions.length - 1}>
            <ul className="size-old" data-testid="profile-versions">
              {versions.slice(1).map((v) => (
                <li key={v.id}>
                  <span>{when(v.created_at)}</span>
                  <b>{sizeText(v.profile, "tops")}, {v.profile.waist} x {v.profile.inseam}, shoe {v.profile.shoe.size}, {sizeText(v.profile, "height")}</b>
                </li>
              ))}
            </ul>
          </Fold>
        </div>
      )}
    </div>
  );
}
