// One secret key per route (CLAUDE.md §5; owner, 2026-11-30, Fit Lab D1).
// Each Supabase secret key bypasses RLS, so each may be read in exactly ONE
// server file, and a key is never shared between routes:
//
//   SUPABASE_SECRET_KEY  -> src/app/api/watchdog/route.ts  (the watchdog)
//   SUPABASE_INBOX_KEY   -> src/app/api/inbox/route.ts     (Fit Lab's Shortcut inbox)
//
// Fails if a key is referenced anywhere else under src/, if either allowed
// file names the other's key, if a generic service-role name appears outside
// them, if an allowed file becomes a client module, or if anything reaches for
// a NEXT_PUBLIC_ copy of a key (which would ship it to browsers).
// Run: pnpm check:secret-key (also part of pnpm lint).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "src");

const PAIRS = {
  SUPABASE_SECRET_KEY: join(src, "app", "api", "watchdog", "route.ts"),
  SUPABASE_INBOX_KEY: join(src, "app", "api", "inbox", "route.ts"),
};
const ALLOWED_FILES = new Set(Object.values(PAIRS));
const GENERIC = /SUPABASE_SERVICE_ROLE_KEY|service_role/;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(tsx?|jsx?|mjs|cjs)$/.test(p) ? [p] : [];
  });
}

const problems = [];
for (const file of walk(src)) {
  const text = readFileSync(file, "utf8");
  const rel = relative(root, file).split(sep).join("/");
  if (/NEXT_PUBLIC_SUPABASE_(SECRET|SERVICE|INBOX)/.test(text)) {
    problems.push(`${rel}: a NEXT_PUBLIC_ secret key would ship to the browser`);
  }
  if (ALLOWED_FILES.has(file) && /^\s*["']use client["']/m.test(text)) {
    problems.push(`${rel}: must stay a server module`);
  }
  text.split(/\r?\n/).forEach((line, i) => {
    for (const [key, home] of Object.entries(PAIRS)) {
      if (line.includes(key) && file !== home) {
        problems.push(`${rel}:${i + 1}: ${key} referenced outside ${relative(root, home).split(sep).join("/")}`);
      }
    }
    if (GENERIC.test(line) && !ALLOWED_FILES.has(file)) {
      problems.push(`${rel}:${i + 1}: a Supabase service-role key referenced outside its route`);
    }
  });
}

if (problems.length) {
  for (const p of problems) console.error(p);
  console.error(`\ncheck:secret-key: ${problems.length} violation(s).`);
  process.exit(1);
}
console.log("check:secret-key: clean (watchdog and inbox routes, one key each).");
