"use client";

// Handing a picture (and optional text) to the phone's share sheet (Fit Lab's
// export, 6.3; the Parlays share, Dec 7). Where the browser cannot share a
// file, the picture downloads and the text goes to the clipboard.
//
// iOS opens the sheet only straight after a tap: call this from a click
// handler, never after a long wait.

export type ShareOutcome = "shared" | "cancelled" | "downloaded";

export async function shareFiles(blob: Blob, name: string, text?: string): Promise<ShareOutcome> {
  const file = new File([blob], `${name.replace(/[^\w-]+/g, "-").toLowerCase() || "image"}.png`, { type: "image/png" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name, ...(text ? { text } : {}) });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  if (text) await navigator.clipboard?.writeText(text).catch(() => undefined);
  return "downloaded";
}
