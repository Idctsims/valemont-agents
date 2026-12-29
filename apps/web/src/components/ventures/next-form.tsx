"use client";

import { useState } from "react";

/** "What's the next move?": one line, or one of the easy ones under it. */
export function NextForm({ name, ideas, onSet, autoFocus = false, children }: { name: string; ideas: string[]; onSet: (text: string) => void; autoFocus?: boolean; children?: React.ReactNode }) {
  const [value, setValue] = useState("");
  return (
    <form
      data-testid="venture-next-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSet(value.trim());
      }}
    >
      <p className="text-sm text-text-muted">{name}</p>
      <h2 className="font-display text-3xl text-text">What&apos;s the next move?</h2>
      <input
        value={value}
        maxLength={300}
        // The owner tapped a dark place to get here.
        autoFocus={autoFocus}
        onChange={(e) => setValue(e.target.value)}
        placeholder="One small step"
        aria-label={`Next move for ${name}`}
        className="scene-input"
      />
      {ideas.length > 0 && (
        <div className="scene-chips">
          {ideas.map((q) => (
            <button key={q} type="button" onClick={() => onSet(q)}>
              <span className="truncate">{q}</span>
            </button>
          ))}
        </div>
      )}
      <div className="scene-acts">
        <button type="submit" className="scene-go">Turn the lights on</button>
        {children}
      </div>
    </form>
  );
}
