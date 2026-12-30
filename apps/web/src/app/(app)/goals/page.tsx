import type { Metadata } from "next";

import { GoalRow } from "@/components/goals/goal-row";
import { GoalsPage } from "@/components/goals/goals-page";
import { requireOwner } from "@/lib/auth";
import { byMonth, ideas } from "@/lib/goals/city";
import { ensureRollover, finishedSince, loadDailies, longTermGoals, monthGoals, weekGoals, weekHistory, type PastWeek } from "@/lib/goals/data";
import { addDays, localToday, monthName, monthStart, weekRange, weekStart } from "@/lib/goals/period";
import { ordered } from "@/lib/goals/types";
import { VIEWS, type View } from "@/lib/goals/views";
import { createClient } from "@/lib/supabase/server";
import { floorsFor, ventureLinks } from "@/lib/ventures/data";

export const metadata: Metadata = { title: "Goals" };

export default async function Goals({ searchParams }: PageProps<"/goals">) {
  await requireOwner();
  const asked = (await searchParams).view;
  const supabase = await createClient();
  const today = localToday();
  const year = Number(today.slice(0, 4));
  // The goals wait for the rollover (a carried goal must exist before it is
  // read); everything else loads beside it.
  const [links, dailies, finished, [week, month, long, weeks]] = await Promise.all([
    ventureLinks(supabase),
    loadDailies(supabase, today),
    finishedSince(supabase, `${year}-01-01`),
    ensureRollover(supabase).then(() =>
      Promise.all([weekGoals(supabase, today), monthGoals(supabase, today), longTermGoals(supabase), weekHistory(supabase, today)]),
    ),
  ]);
  const floors = await floorsFor(supabase, [...new Set(long.map((g) => g.venture_id).filter((v): v is string => !!v))]);
  const last = weeks.find((w) => w.monday === addDays(weekStart(today), -7))?.goals ?? [];

  const views = VIEWS.filter((v) => v.key !== "today" || dailies);
  const first: View = views.find((v) => v.key === asked)?.key ?? views[0].key;

  return (
    <>
      <h1 className="sr-only">Goals</h1>
      <GoalsPage
        first={first}
        today={today}
        weekLabel={weekRange(weekStart(today)).replace(" – ", " to ")}
        monthLabel={monthName(monthStart(today))}
        goals={[...week, ...month, ...long]}
        ideas={ideas(links.options, last, week)}
        floors={floors}
        dailies={dailies}
        year={year}
        months={byMonth(finished, year)}
        weeks={<Weeks weeks={weeks} />}
        ventures={links.options}
        ventureNames={links.names}
      />
    </>
  );
}

/** The honest record, week by week: done, moved on and dropped. */
function Weeks({ weeks }: { weeks: PastWeek[] }) {
  if (weeks.length === 0) {
    return <p className="mt-6 text-base text-text-muted">No finished weeks yet. Your first one closes on Sunday night.</p>;
  }
  return (
    <section aria-label="Past weeks" data-testid="goals-history" className="mt-8">
      <h2 className="font-display text-3xl text-text">Week by week</h2>
      <ul className="mt-1">
        {weeks.map(({ monday, goals }) => (
          <li key={monday} className="border-b border-border last:border-b-0">
            <details>
              <summary className="flex cursor-pointer summary-plain items-center justify-between gap-4 py-4 text-base text-text">
                {weekRange(monday).replace(" – ", " to ")}
                <span data-testid="history-fraction" className="text-sm text-text-muted">
                  {goals.filter((g) => g.status === "done" && !g.moved).length} of {goals.length} done
                </span>
              </summary>
              <ul className="mb-4">{ordered(goals).map((g) => <GoalRow key={g.id} goal={g} />)}</ul>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
