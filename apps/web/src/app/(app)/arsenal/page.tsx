import type { Metadata } from "next";

import { cookies, headers } from "next/headers";

import { ArmMe } from "@/components/arsenal/arm-me";
import { ArsenalRoom } from "@/components/arsenal/arsenal-nav";
import { DropCards } from "@/components/arsenal/drop-cards";
import { PastPacks } from "@/components/arsenal/past-packs";
import { pastDrops, todayDrop, unverifiedRefs } from "@/lib/arsenal/data";
import { PACK_COOKIE } from "@/lib/arsenal/pack";
import { requireOwner } from "@/lib/auth";
import { MARKER_HEADER, decideMarker } from "@/lib/capital/marker";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "The Arsenal" };

// The Arsenal (docs/arsenal.md, db/054, db/059), as the daily pack (the
// approved mock, owner, Dec 29):
//   Today's pack    ripped open into three references and the day's word.
//   Arm me          say what you are walking into; three cards stream in.
//   Earlier packs   the last two weeks, newest first.
//   Not confirmed   cards the checker could not stand behind, with the
//                   reason. They never land in a pack.
// A test row shows only to a request with the verified e2e marker.

export default async function ArsenalPage() {
  await requireOwner();
  const supabase = await createClient();
  const withTests = decideMarker((await headers()).get(MARKER_HEADER), process.env).kind === "test";
  const [today, past, unverified] = await Promise.all([
    todayDrop(supabase, { withTests }), pastDrops(supabase, { withTests }), unverifiedRefs(supabase, { withTests }),
  ]);

  const opened = (await cookies()).get(PACK_COOKIE)?.value === String(today?.id);

  return (
    <ArsenalRoom current="today" title="Today’s pack">
      {today ? (
        <DropCards key={today.id} dropId={today.id} date={today.date} word={today.word} refs={today.refs} opened={opened} />
      ) : (
        <p data-testid="arsenal-empty" className="ars-note">Today’s pack lands at 5:30 in the morning.</p>
      )}
      <ArmMe />
      <PastPacks past={past} unverified={unverified} />
    </ArsenalRoom>
  );
}
