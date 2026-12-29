import type { Metadata } from "next";
import Link from "next/link";

import { Fold } from "@/components/ui/fold";
import { Bay } from "@/components/ventures/bay";
import { NewVenture } from "@/components/ventures/new-venture";
import { requireOwner } from "@/lib/auth";
import { localToday } from "@/lib/goals/period";
import { createClient } from "@/lib/supabase/server";
import { listVentures } from "@/lib/ventures/data";
import { ledgerOrder } from "@/lib/ventures/types";

export const metadata: Metadata = { title: "Ventures" };

export default async function VenturesPage() {
  await requireOwner();
  const supabase = await createClient();
  const all = await listVentures(supabase);
  const live = ledgerOrder(all.filter((v) => !v.archived_at));
  const archived = ledgerOrder(all.filter((v) => v.archived_at));

  return (
    <>
      <Bay ventures={live} today={localToday()} />
      <div className="mt-6 lg:max-w-3xl">
        <NewVenture />
        {archived.length > 0 && (
          <Fold label="Put away" count={archived.length} testId="ventures-archived">
            {archived.map((v) => (
              <li key={v.id} data-testid="venture-row" data-slug={v.slug} className="border-b border-border last:border-b-0">
                <Link href={`/ventures/${v.slug}`} className="tap flex items-center font-display text-xl text-text">{v.name}</Link>
              </li>
            ))}
          </Fold>
        )}
      </div>
    </>
  );
}
