// Route policy, shared by src/proxy.ts and the login flow.

export const LOGIN_PATH = "/login";

/**
 * Reachable with no session. Nothing else is.
 *
 * /api/watchdog has no session by nature (cron-job.org calls it) and is
 * protected by its own bearer token inside the route; it must not be
 * redirected to /login.
 *
 * /api/inbox is the same: the iOS Shortcut has no session, and the route
 * checks its own hashed, revocable token (db/096) before anything else.
 */
export const PUBLIC_PATHS = ["/privacy", "/offline", "/api/watchdog", "/api/inbox"] as const;

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Where to send the owner after login. Only same-origin absolute paths are
 * accepted, so `?next=` cannot be used as an open redirect.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== "string") return "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return "/";
  }
  if (next === LOGIN_PATH || next.startsWith(`${LOGIN_PATH}?`)) return "/";
  return next;
}
