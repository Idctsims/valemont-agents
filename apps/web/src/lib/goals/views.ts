// The Goals page's views. Kept out of the "use client" file: a server page that
// reads a value exported from one gets a reference, not the value.
export const VIEWS = [
  { key: "today", label: "Today" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "long-term", label: "Long term" },
  { key: "history", label: "Past" },
] as const;
export type View = (typeof VIEWS)[number]["key"];
