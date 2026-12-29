import { UnverifiedReason } from "@/components/arsenal/unverified-reason";
import { PackThumb } from "@/components/arsenal/pack-thumb";
import { Fold } from "@/components/ui/fold";
import { plainWork } from "@/lib/arsenal/pack";
import { dropDate, type PastDrop, type UnverifiedRef } from "@/lib/arsenal/types";

/** Under the pack: the last two weeks' packs, and the cards nobody could confirm. */
export function PastPacks({ past, unverified }: { past: PastDrop[]; unverified: UnverifiedRef[] }) {
  return (
    <div className="ars-folds">
      <Fold label="Earlier packs" count={past.length} testId="arsenal-past" lockWhenEmpty>
        {past.map((d) => (
          <li key={d.id} data-testid="past-drop" className="border-b border-border py-4">
            <p className="font-display text-2xl">{dropDate(d.date)}</p>
            <p className="text-text-muted">The word was {d.word}{d.isTest && " (test)"}</p>
            <ul className="past-refs">
              {d.refs.map((r) => (
                <li key={r.id}>
                  <PackThumb id={r.id} room={r.room} />
                  <span><b>{r.title}</b>{r.deployLine}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </Fold>
      <Fold label="Not confirmed" count={unverified.length} testId="arsenal-unverified" lockWhenEmpty>
        {unverified.map((u) => (
          <li key={u.id} data-testid="unverified-ref" className="border-b border-border py-3">
            <p>{u.title}{u.isTest && " (test)"}</p>
            <p className="text-sm text-text-muted">{plainWork(u.sourceWork)}</p>
            <UnverifiedReason note={u.note} />
          </li>
        ))}
      </Fold>
    </div>
  );
}
