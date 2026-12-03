// ESPN passthrough for the Railway worker (owner, 2026-12-03).
//
// ESPN answers HTTP 403 to the worker from Railway's addresses (sfo and US
// East, since 17:40 UTC Dec 2) and 200 to the owner's machine. This Worker
// relays EXACTLY the two requests workers/sports/espn.py makes, and nothing
// else, so it is not an open proxy:
//
//   GET /apis/site/v2/sports/<sport>/<league>/scoreboard?dates=&groups=&limit=
//       -> https://site.api.espn.com/apis/site/v2/sports/<sport>/<league>/scoreboard
//   GET /core/v2/sports/golf/leagues/pga/events/<digits>?lang=&region=
//       -> https://sports.core.api.espn.com/v2/sports/golf/leagues/pga/events/<digits>
//
// <sport>/<league> must be one of the registry's espn_path values
// (sports_leagues, db/065). Every request must carry the shared secret in
// x-valemont-proxy (a Worker secret, PROXY_SECRET); anything else is 403/404
// with no upstream call. Only the allowed query keys are forwarded. The
// response body and status pass through; no cookies, no caching.

const LEAGUES = new Set([
  "tennis/atp", "football/college-football", "soccer/eng.1", "racing/f1",
  "basketball/mens-college-basketball", "baseball/mlb", "soccer/usa.1",
  "basketball/nba", "football/nfl", "hockey/nhl", "golf/pga",
  "soccer/uefa.champions", "mma/ufc", "tennis/wta",
]);
const SCOREBOARD = /^\/apis\/site\/v2\/sports\/([a-z]+\/[a-z0-9.-]+)\/scoreboard$/;
const CORE_EVENT = /^\/core\/v2\/sports\/(golf)\/leagues\/(pga)\/events\/(\d{1,12})$/;
const SITE_KEYS = new Set(["dates", "groups", "limit"]);
const CORE_KEYS = new Set(["lang", "region"]);
const VALUE = /^[A-Za-z0-9-]{1,40}$/;

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function query(src, allowed) {
  const out = new URLSearchParams();
  for (const [k, v] of src) {
    if (!allowed.has(k) || !VALUE.test(v)) return null;
    out.set(k, v);
  }
  return out;
}

export function route(pathname, search) {
  let m = SCOREBOARD.exec(pathname);
  if (m && LEAGUES.has(m[1])) {
    const q = query(new URLSearchParams(search), SITE_KEYS);
    if (q === null) return null;
    return `https://site.api.espn.com/apis/site/v2/sports/${m[1]}/scoreboard${q.size ? "?" + q : ""}`;
  }
  m = CORE_EVENT.exec(pathname);
  if (m) {
    const q = query(new URLSearchParams(search), CORE_KEYS);
    if (q === null) return null;
    return `https://sports.core.api.espn.com/v2/sports/${m[1]}/leagues/${m[2]}/events/${m[3]}${q.size ? "?" + q : ""}`;
  }
  return null;
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET") return new Response("method not allowed", { status: 405 });
    const secret = env.PROXY_SECRET || "";
    const given = request.headers.get("x-valemont-proxy") || "";
    if (secret.length < 32 || !timingSafeEqual(given, secret)) {
      return new Response("forbidden", { status: 403 });
    }
    const url = new URL(request.url);
    const upstream = route(url.pathname, url.search);
    if (upstream === null) return new Response("not found", { status: 404 });
    const r = await fetch(upstream, {
      headers: { "User-Agent": "valemont-worker", "Accept": "application/json" },
      cf: { cacheTtl: 0, cacheEverything: false },
    });
    return new Response(r.body, {
      status: r.status,
      headers: { "Content-Type": r.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" },
    });
  },
};
