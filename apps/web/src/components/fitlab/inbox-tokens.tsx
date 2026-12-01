"use client";

import { useState, useTransition } from "react";

import { createToken, revokeToken } from "@/app/(app)/settings/inbox/actions";
import { button } from "@/components/ui/button";
import type { TokenRow } from "@/lib/fitlab/data";

// Create and revoke the Shortcut's tokens (db/096). A new token shows ONCE:
// the database keeps only its sha256, so it can never be shown again.

const field =
  "tap w-full rounded-inner border border-border bg-surface-2 px-4 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent";

function when(iso: string | null): string {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });
}

export function InboxTokens({ tokens, endpoint }: { tokens: TokenRow[]; endpoint: string }) {
  const [label, setLabel] = useState("iPhone");
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function create() {
    start(async () => {
      const res = await createToken({ label });
      if (res.ok) {
        setFresh(res.token);
        setCopied(false);
        setError(null);
      } else setError(res.error);
    });
  }

  function revoke(id: number) {
    start(async () => {
      const res = await revokeToken({ id });
      setError(res.ok ? null : res.error);
    });
  }

  async function copy() {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the token and copy it by hand.");
    }
  }

  return (
    <div className="flex flex-col gap-8" aria-busy={busy}>
      <section className="rounded-card border border-border bg-surface p-5 sm:p-6">
        <h2 className="font-display text-2xl text-text">New token</h2>
        <p className="mt-2 text-sm text-text-muted">
          One per device. The Shortcut sends it with every share. Revoke it here if the phone is lost.
        </p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <label className="flex-1">
            <span className="sr-only">Device name</span>
            <input data-testid="token-label" className={field} value={label} maxLength={60}
                   onChange={(e) => setLabel(e.target.value)} placeholder="Device name" />
          </label>
          <button type="button" data-testid="token-create" className={button.primary} disabled={busy} onClick={create}>
            Create token
          </button>
        </div>
        {fresh && (
          <div data-testid="token-fresh" className="mt-5 rounded-inner border border-accent bg-surface-2 p-4">
            <p className="text-sm text-text">Copy it now. It won&apos;t be shown again.</p>
            <p data-testid="token-value" className="mt-3 font-mono text-sm break-all text-text select-all">{fresh}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={button.secondary} onClick={copy}>{copied ? "Copied" : "Copy token"}</button>
              <button type="button" className={button.ghost} onClick={() => setFresh(null)}>Done</button>
            </div>
            <p className="mt-4 text-sm text-text-muted">
              Paste it into the Shortcut&apos;s Token text, and use this address: <span className="font-mono text-text">{endpoint}</span>
            </p>
          </div>
        )}
        {error && <p role="alert" data-testid="token-error" className="mt-3 text-sm text-danger">{error}</p>}
      </section>

      <section>
        <h2 className="label-mono mb-3 text-text-muted">Tokens</h2>
        {tokens.length === 0 ? (
          <p className="text-sm text-text-muted">No tokens yet. Create one for your iPhone.</p>
        ) : (
          <ul className="border-t border-border">
            {tokens.map((t) => (
              <li key={t.id} data-testid="token-row" className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-4">
                <div className="min-w-0">
                  <p className="text-base text-text">{t.label}</p>
                  <p className="mt-1 text-xs text-text-muted">
                    Created {when(t.created_at)}. Last used {when(t.last_used_at)}.
                  </p>
                </div>
                {t.revoked_at ? (
                  <span className="text-sm text-text-muted">Revoked {when(t.revoked_at)}</span>
                ) : (
                  <button type="button" data-testid="token-revoke" className={button.secondary} disabled={busy}
                          onClick={() => revoke(t.id)}>
                    Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
