"use client";

import { useEffect, useRef, useState } from "react";

import { PackCard } from "@/components/arsenal/pack-card";
import { RefCardBody } from "@/components/arsenal/ref-card";
import { SaveButton } from "@/components/arsenal/save-button";
import { MAX_SITUATION, parseArmLine, type ArmCard } from "@/lib/arsenal/arm-stream";
import { backFlag, checkTagKind, ROOM_LABEL, ROOMS, type Room } from "@/lib/arsenal/types";

// Arm Me (Chat 5 Phase 2; docs/arsenal.md §9.3): say what you are walking
// into, pick the room if you like, and three references stream in, card 1 as soon as it is
// written. Each turns over like the pack's. A new card
// is "Unchecked until saved"; saving it sends it to the verifier ("Checking").
// A card that already exists comes back with its real tag, and one the
// owner already has is marked "From your Arsenal". A refusal (rate limit,
// budget, input) is the route's own sentence.

type Status = "idle" | "arming" | "done";

export function ArmMe() {
  const [situation, setSituation] = useState("");
  const [room, setRoom] = useState<Room | null>(null);
  const [cards, setCards] = useState<ArmCard[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [budgetMode, setBudgetMode] = useState(false);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function arm(e: React.FormEvent) {
    e.preventDefault();
    if (!situation.trim() || status === "arming") return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setCards([]);
    setError(null);
    setNote(null);
    setBudgetMode(false);
    setStatus("arming");
    try {
      const res = await fetch("/api/arsenal/arm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ situation, room }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        setError((await res.text()) || "Arm Me didn't answer. Try again.");
        setStatus("idle");
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (value) buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = done ? "" : lines.pop() ?? "";
        for (const line of done ? [...lines, buffer] : lines) {
          const msg = parseArmLine(line);
          if (!msg) continue;
          if (msg.type === "start") setBudgetMode(msg.budgetMode);
          else if (msg.type === "card") setCards((cs) => [...cs, msg.card]);
          else if (msg.type === "done") setNote(msg.note);
          else if (msg.type === "error") setError(msg.message);
        }
        if (done) break;
      }
      setStatus("done");
    } catch {
      if (!ctrl.signal.aborted) setError("The connection dropped. What arrived is above; try again for the rest.");
      setStatus("done");
    }
  }

  const left = MAX_SITUATION - situation.length;
  const typed = situation.trim().length > 0;
  return (
    <section aria-label="Arm me" data-testid="arm-me" className="arm">
      <form data-testid="arm-form" onSubmit={arm} aria-describedby={left < 40 ? "arm-count" : undefined}>
        <div className="arm-bar">
          <textarea id="arm-situation" data-testid="arm-situation" value={situation} rows={1} maxLength={MAX_SITUATION}
                    aria-label="What are you walking into?" placeholder="What are you walking into?"
                    onChange={(e) => setSituation(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }} />
          <button type="submit" data-testid="arm-submit" disabled={!typed || status === "arming"}>
            {status === "arming" ? "Arming" : "Arm me"}
          </button>
        </div>
        {left < 40 && <p id="arm-count" className="arm-count">{left} letters left</p>}
        {typed && (
          <div role="radiogroup" aria-label="Room (optional)" className="ars-tabs arm-rooms">
            {ROOMS.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={room === r} data-testid={`arm-room-${r}`}
                      onClick={() => setRoom(room === r ? null : r)}>{ROOM_LABEL[r]}</button>
            ))}
          </div>
        )}
      </form>

      {status === "arming" && (
        <p data-testid="arm-status" role="status" className="ars-note">{cards.length} of 3 cards ready{budgetMode ? ", on the cheaper writer" : ""}</p>
      )}
      {error && <p role="alert" data-testid="arm-error" className="ars-note text-danger">{error}</p>}
      {note && <p data-testid="arm-note" className="ars-note">{note}</p>}

      {cards.length > 0 && (
        <ol data-testid="arm-cards" aria-busy={status === "arming"} className="pc-row">
          {cards.map((c) => <ArmCardItem key={c.id} c={c} />)}
        </ol>
      )}
    </section>
  );
}

function ArmCardItem({ c }: { c: ArmCard }) {
  const [saved, setSaved] = useState(c.saved);
  const tag = checkTagKind({ verification: c.verification, status: c.status, saved, held: c.held });
  return (
    <PackCard data-testid="arm-card" data-ref-id={c.id} data-key={c.canonical_key} flag={backFlag(tag)}
              face={{ kind: "ref", id: c.id, title: c.title, work: c.source_work, line: c.deploy_line, meaning: c.meaning, room: c.room }}
              star={<SaveButton refId={c.id} saved={saved} label={c.title} onChange={setSaved} />}>
      <RefCardBody c={{
        category: c.category, title: c.title, sourceWork: c.source_work, origin: c.origin, quote: c.quote,
        quoteBy: c.quote_by, meaning: c.meaning, deployLine: c.deploy_line, room: c.room, sourceUrl: c.source_url,
        tag, tagNote: c.verification_note, isTest: c.is_test, fromArsenal: c.in_arsenal, sayNoSource: true,
      }} />
    </PackCard>
  );
}
