"use client";

import { useEffect } from "react";

/** Copies the page's colour to the body, so the space behind the dock matches. */
export function ScreenTone({ page }: { page: string | null }) {
  useEffect(() => {
    if (!page) return;
    document.body.style.setProperty("--screen-c", page);
    return () => void document.body.style.removeProperty("--screen-c");
  }, [page]);
  return null;
}
