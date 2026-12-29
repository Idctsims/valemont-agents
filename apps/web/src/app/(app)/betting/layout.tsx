import { BettingNav } from "@/components/betting/betting-nav";
import { BettingStore } from "@/components/betting/betting-store";
import { Slip } from "@/components/betting/slip";
import { requireOwner } from "@/lib/auth";

// /betting: the sections on every view, the slip over them, and the slip's legs and the unit kept in this browser across
// them. Read-only: nothing here bets, and nothing ever bets automatically
// (CLAUDE.md §1).

export default async function BettingLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return (
    <BettingStore>
      {/* The approved mock's palette for every betting page (tokens.css, :has(.betting-theme)). */}
      <div className="betting-theme">
        <BettingNav />
        {children}
        <Slip />
      </div>
    </BettingStore>
  );
}
