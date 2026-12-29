"use client";

import { ChatCircleText } from "@phosphor-icons/react";

import { useWags } from "@/components/wags/wags-provider";

// Ask Wags about this fit (Fit Lab 6.5): opens the existing Wags with Fit
// Lab's context (db/100 ctx_fitlab), and on a fit's page that fit by id.
// Wags stays read-only here.

export function AskWagsFit({ label, slug, className, say = "Ask Wags about this" }: { label: string; slug?: string; className?: string; say?: string }) {
  const wags = useWags();
  return (
    <button type="button" data-testid="fitlab-ask-wags" onClick={() => wags.open({ label: `Fit Lab · ${label}`, pillar: "fitlab", slug })}
            className={className ?? "tap inline-flex items-center gap-2 rounded-pill px-3 text-sm text-text-muted transition-colors hover:bg-surface-2 hover:text-text"}>
      <ChatCircleText size={18} aria-hidden />
      {say}
    </button>
  );
}
