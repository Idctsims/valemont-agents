// Content-Security-Policy, built per request in src/proxy.ts.
//
// Scripts: nonce + 'strict-dynamic'. Next reads the nonce from the request's
// CSP header and stamps it on its own scripts, so no inline script runs
// without it. Styles allow 'unsafe-inline' because React style attributes
// (progress widths) cannot carry a nonce; style injection is the low-risk
// half of XSS, and scripts stay locked.
export function buildCsp(nonce: string, opts: { dev: boolean; https: boolean }): string {
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL;
  // ESPN's CDN: the Parlays share picture fetches headshots and logos to draw
  // them (Dec 7, 2026; ESPN answers Access-Control-Allow-Origin: *).
  const connect = ["'self'", "https://a.espncdn.com"];
  const img = ["'self'", "data:", "blob:", "https://image.tmdb.org", "https://a.espncdn.com"];
  if (supabase) {
    const origin = new URL(supabase).origin;
    connect.push(origin, origin.replace(/^http/, "ws"));
    // Fit Lab's images: signed, short-lived links from the private fitlab bucket (db/096).
    img.push(origin);
  }
  // The finder's result thumbnails (Fit Lab 6.4): SerpApi's image cache and Google's.
  img.push("https://serpapi.com", "https://*.gstatic.com");
  if (opts.dev) connect.push("ws:"); // dev-server hot reload

  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // TMDB posters and provider logos (Screening Room, db/051), loaded direct;
    // ESPN team logos on /betting (owner, Nov 15: like the mock), loaded direct.
    `img-src ${img.join(" ")}`,
    "font-src 'self'",
    // The trailer embed on a title page, privacy-enhanced YouTube only.
    "frame-src https://www.youtube-nocookie.com",
    `connect-src ${connect.join(" ")}`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (opts.https) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function newNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}
