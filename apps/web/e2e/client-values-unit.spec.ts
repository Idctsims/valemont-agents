import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { expect, test } from "@playwright/test";

// A server file that reads a plain value (a list, a helper) exported from a
// "use client" file gets a reference, not the value: it type-checks, builds,
// and crashes when the page opens. That took /goals down on Dec 29.

const SRC = resolve(__dirname, "../src");
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => join(SRC, f));
const isClient = (path: string) => /^\s*["']use client["']/.test(readFileSync(path, "utf8"));

test("server files import only components and types from client files", () => {
  const clients = new Set(files.filter(isClient));
  const bad: string[] = [];
  for (const file of files) {
    if (clients.has(file)) continue;
    for (const [, names, from] of readFileSync(file, "utf8").matchAll(/import\s+\{([^}]*)\}\s+from\s+"([^"]+)"/g)) {
      const base = from.startsWith("@/") ? join(SRC, from.slice(2)) : from.startsWith(".") ? resolve(dirname(file), from) : null;
      const target = base && [".tsx", ".ts"].map((e) => base + e).find((p) => existsSync(p));
      if (!target || !clients.has(target)) continue;
      for (const name of names.split(",").map((n) => n.trim()).filter((n) => n && !n.startsWith("type "))) {
        const component = /^[A-Z]/.test(name) && /[a-z]/.test(name);
        if (!component) bad.push(`${file.slice(SRC.length + 1)}: ${name}`);
      }
    }
  }
  expect(bad).toEqual([]);
});
