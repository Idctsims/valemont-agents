import "server-only";

import { generateText, NoObjectGeneratedError, Output, type LanguageModelUsage, type ModelMessage } from "ai";
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

import { checkBudget, recordUsage, type BudgetCheck } from "@/lib/ai/budget";
import { chatProviderOptions, languageModel, usageOf } from "@/lib/ai/claude";
import { mockAllowed } from "@/lib/ai/policy";
import { CHEAPEST_MODEL, WAGS_MODEL } from "@/lib/ai/pricing";
import { Refusal } from "@/lib/action-result";

// Fit Lab 6.5's two web-side calls (the build match, the colour check): one
// structured Sonnet answer under the budget guard (non-critical: Haiku from
// 80%, refused at 100%), its usage recorded, one retry when the answer does not
// fit the schema or the check. In the e2e mock (VERCEL unset, WAGS_MOCK=1) no
// model is called and nothing is recorded; a local e2e may force the budget
// with x-wags-e2e-budget (mock only, the Arm Me pattern).

export type Answer<T> = { value: T; model: string; usageId: number | null };

export async function structuredCall<S extends z.ZodType, T>(opts: {
  supabase: SupabaseClient;
  ownerId: string;
  purpose: "fitlab_build" | "fitlab_colour";
  messages: ModelMessage[];
  schema: S;
  /** Turns the schema's output into the checked value; throws when it doesn't hold. */
  check: (raw: z.infer<S>) => T;
  /** The e2e mock's answer, run through `check` too. */
  mock: () => z.infer<S>;
  failMessage: string;
}): Promise<Answer<T>> {
  const mock = mockAllowed(process.env);
  let budget: BudgetCheck = await checkBudget(opts.supabase, opts.ownerId, { model: WAGS_MODEL, critical: false });
  if (mock) {
    const forced = (await headers()).get("x-wags-e2e-budget");
    if (forced === "over") {
      budget = { kind: "refuse", message: "This month's AI budget is spent ($20.00 of $20.00). Fit Lab's stylist is back on the 1st, or when the budget is raised.", spentUsd: 20, budgetUsd: 20 };
    } else if (forced === "downgrade") {
      budget = { kind: "downgrade", model: CHEAPEST_MODEL, spentUsd: 16.5, budgetUsd: 20 };
    }
  }
  if (budget.kind === "refuse") throw new Refusal(budget.message.replace("Wags is back", "Fit Lab's stylist is back"));
  if (mock) return { value: opts.check(opts.mock()), model: "mock", usageId: null };

  const model = await languageModel(budget.model);
  const record = async (u: LanguageModelUsage): Promise<number | null> => {
    try {
      return (await recordUsage(opts.supabase, { purpose: opts.purpose, model: budget.model, usage: usageOf(u), critical: false })).id;
    } catch (e) {
      console.error(`${opts.purpose} usage:`, e instanceof Error ? e.message : e);
      return null;
    }
  };
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await generateText({
        model: model.model,
        messages: opts.messages,
        output: Output.object({ schema: opts.schema }),
        maxOutputTokens: 1200,
        providerOptions: chatProviderOptions(budget.model),
      });
      const usageId = await record(result.usage);
      return { value: opts.check(result.output as z.infer<S>), model: budget.model, usageId };
    } catch (e) {
      // An answer that didn't fit the schema was still a paid call: record it.
      if (NoObjectGeneratedError.isInstance(e) && e.usage) await record(e.usage);
      lastError = e instanceof Error ? e.message : String(e);
      console.error(`${opts.purpose} attempt ${attempt + 1}:`, lastError);
    }
  }
  throw new Refusal(opts.failMessage);
}
