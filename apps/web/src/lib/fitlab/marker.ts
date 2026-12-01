import "server-only";

import { headers } from "next/headers";

import { MARKER_HEADER, decideMarker, type MarkerDecision } from "@/lib/capital/marker";

// The e2e marker (db/027 pattern) for Fit Lab: a verified marker makes a read
// show test rows and a write go through the add_test_* helpers (db/096). A
// marker that does not verify is refused by writes and ignored by reads.

export async function fitlabMarker(): Promise<MarkerDecision> {
  return decideMarker((await headers()).get(MARKER_HEADER), process.env);
}

export async function showTests(): Promise<boolean> {
  return (await fitlabMarker()).kind === "test";
}
