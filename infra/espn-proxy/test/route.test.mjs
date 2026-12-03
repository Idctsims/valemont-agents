// node --test infra/espn-proxy/test  (Node 18+; no dependencies)
import assert from "node:assert/strict";
import test from "node:test";
import worker, { route } from "../src/index.js";

const SECRET = "s".repeat(40);

test("the scoreboard of a registered league, with its query", () => {
  assert.equal(route("/apis/site/v2/sports/basketball/nba/scoreboard", "?dates=20261203"),
    "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261203");
  assert.equal(route("/apis/site/v2/sports/football/college-football/scoreboard", "?limit=500&groups=80&dates=20261202-20261210"),
    "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?limit=500&groups=80&dates=20261202-20261210");
  assert.equal(route("/apis/site/v2/sports/soccer/uefa.champions/scoreboard", ""),
    "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard");
});

test("the golf core event", () => {
  assert.equal(route("/core/v2/sports/golf/leagues/pga/events/401703521", "?lang=en&region=us"),
    "https://sports.core.api.espn.com/v2/sports/golf/leagues/pga/events/401703521?lang=en&region=us");
});

test("anything else is refused", () => {
  for (const [p, q] of [
    ["/apis/site/v2/sports/basketball/wnba/scoreboard", ""],          // not registered
    ["/apis/site/v2/sports/basketball/nba/teams", ""],                // another endpoint
    ["/apis/site/v2/sports/basketball/nba/scoreboard", "?url=x"],     // an unknown key
    ["/apis/site/v2/sports/basketball/nba/scoreboard", "?dates=a/b"], // a bad value
    ["/apis/site/v2/sports/../../x/scoreboard", ""],
    ["/core/v2/sports/football/leagues/nfl/events/1", ""],
    ["/core/v2/sports/golf/leagues/pga/events/1/competitions", ""],
    ["https://evil.example/", ""],
  ]) assert.equal(route(p, q), null, p + q);
});

test("no secret, a wrong secret or a POST never reaches ESPN", async () => {
  const calls = [];
  globalThis.fetch = async (u) => { calls.push(u); return new Response("{}", { status: 200 }); };
  const env = { PROXY_SECRET: SECRET };
  const u = "https://p.example/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261203";
  assert.equal((await worker.fetch(new Request(u), env)).status, 403);
  assert.equal((await worker.fetch(new Request(u, { headers: { "x-valemont-proxy": "x".repeat(40) } }), env)).status, 403);
  assert.equal((await worker.fetch(new Request(u, { method: "POST", headers: { "x-valemont-proxy": SECRET } }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(u, { headers: { "x-valemont-proxy": SECRET } }), { PROXY_SECRET: "short" })).status, 403);
  assert.equal(calls.length, 0);
  const ok = await worker.fetch(new Request(u, { headers: { "x-valemont-proxy": SECRET } }), env);
  assert.equal(ok.status, 200);
  assert.deepEqual(calls, ["https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261203"]);
  const nf = await worker.fetch(new Request("https://p.example/x", { headers: { "x-valemont-proxy": SECRET } }), env);
  assert.equal(nf.status, 404);
  assert.equal(calls.length, 1);
});
