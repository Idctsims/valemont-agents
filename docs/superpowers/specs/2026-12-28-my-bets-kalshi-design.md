# My Bets, with Kalshi connected: design

Status: **approved by the owner, 2026-12-28.**
This is step 1 of 3. Steps 2 (screenshots) and 3 (live tracker) each get their
own short design; §9 says what step 1 leaves ready for them.

## 1. Intent

The owner places real bets on Kalshi by hand and has nowhere to see how they
are doing. The "I placed this on Kalshi" button has never been used (0 rows),
because there was no profit and loss page behind it. My Bets reads the owner's
Kalshi account, so every bet shows up by itself, with nothing to tap or type.

## 2. Goals, non-goals, anti-goals

**Goals**
- G1. Every bet on the owner's Kalshi account appears within about 5 minutes of
  being placed, wherever it was placed, including bets from before the key.
- G2. Profit and loss in dollars, after fees, for this week, this month and all
  time. A bet sold early counts what was really received.
- G3. A combo shows its legs. A bet that came from one of our tickets says which.
- G4. The numbers agree with Kalshi's own, and the page says so when they don't.

**Non-goals (step 1)**
- Bets from other books, and screenshots (step 2).
- Live leg status, "worth now", alerts, hedge and early payout (step 3).
- The account's cash balance, deposits and withdrawals. They are never read.
- The Capital Tracker. Feeding real bets into it is decided after the numbers
  here have been checked against Kalshi.

**Anti-goals (a failure even if it works)**
- Any path by which this key could place, change, sell or quote anything.
- Real money blended with paper, or counted in an agent's record.
- A wrong profit figure shown with confidence.
- Win rate as the headline.

## 3. Approaches

| | How | Trade-off |
|---|---|---|
| A. Screenshots only | The owner uploads each bet, Claude reads it | Works for any book; the owner must remember, and results still need looking up |
| B. The "placed" button only | One tap on a ticket | Exists and is never used; misses bets not made from our tickets |
| C. Kalshi connected | A view-only key; the worker reads the account | Nothing to do per bet, and exact; Kalshi only, and it needs a second key |

**Picked (owner, 2026-12-28): C first, then A** for PrizePicks and other books
(and as the backup for Kalshi), then the live tracker. The button stays as it is.

## 4. The key, and its limits

Today the project allows one Kalshi key, which creates combo links and cannot
read. This adds a second one that can read and cannot do anything else. The
two never share code or variables.

- **Scope `read` only.** Kalshi documents that a read key gets 403 on every
  write, including orders and cash-out quotes.
- **The worker checks this itself.** At start and once a day it asks Kalshi for
  the key's scopes. If they are anything but exactly `["read"]`, or Kalshi does
  not say, it reads nothing and raises an alert. That matters because **a Kalshi
  key made without choosing scopes gets full access.**
- **Railway only,** as `KALSHI_READ_KEY_ID` and `KALSHI_READ_PRIVATE_KEY`. Never
  Vercel, `.env`, the repo or a chat. Never logged; the id as its last 4 only.
- **One module,** `workers/venues/kalshi/account_reader.py`. It signs only `GET`,
  only for these exact paths, and refuses anything else before signing:
  `/api_keys` (own key's scopes only; other keys in the answer are discarded
  unlogged), `/portfolio/positions`, `/portfolio/fills`,
  `/portfolio/settlements`, `/historical/positions`, `/historical/fills`. It has
  no request body parameter and no general request function.
- **The guard test** (`tests/test_kalshi_key_guard.py`) is widened by exactly
  this file: the new variables and the portfolio paths may appear only there
  (and in its test), and signing only there and in `combo_signer.py`. The public
  client stays unsigned. `/orders` and `/communications` stay banned everywhere.
- **Off switch:** revoke it on kalshi.com. The page keeps what it has and says
  Kalshi is no longer connected.

**CLAUDE.md §1 gains this text, in the same PR:**

> **Second exception, reading the account (owner, 2026-12-28):** one Kalshi key,
> scope `read` only, on Railway only, used solely by
> `venues/kalshi/account_reader.py` to GET the owner's positions, fills and
> settlements for My Bets. It never writes, and the worker refuses to use it if
> its scopes are anything but `read`. A session that adds a path, a method or
> another reader of this key is outside this exception.

## 5. What the owner sees

A fifth tab on Betting, "My Bets", at `/betting/mybets`:

```
Board  Props  Parlays  Record  My Bets

REAL MONEY · Kalshi, read 2 min ago

This week  | Month | All time
+$42.18                      after $3.10 in fees
Staked $120.00 · Got back $162.18 · 9 settled

OPEN · 3                             $45.00 at risk
 Combo · 4 legs            $10.00 → $84.50 if it hits
   from today's Mid ticket                         ⌄
 Lakers win                 $20.00 → $36.40

SETTLED
 Sun Dec 27                                 +$18.20
 Combo · 3 legs   Won      $10.00 → $31.20   +$21.20
 Chiefs win       Sold     $15.00 → $12.00    −$3.00
```

(Figures invented.) Tapping a bet opens its legs, contracts, average price,
fees and times. Win count is shown in the detail line only. Losses use the loss
colour here: this is real money (Capital's no-red rule is for paper).

Other states, each in words: Kalshi not connected yet; no bets yet; the last
read failed, with the time of the last good one; a bet whose figures disagree
with Kalshi's, marked "Check on Kalshi" and named above the total.

## 6. How the money is worked out

Per market, from the account's own trades:
- **Staked:** contracts bought × price paid, plus every fee on that market.
- **Got back:** what sales brought in, plus Kalshi's payout at settlement
  (`revenue_dollars`).
- **Profit:** got back − staked. An open bet has none yet; what was realised on
  a partly sold open bet is shown on the bet and joins the totals when it closes.

Kalshi records only a direction, so selling YES and buying NO look alike. A
trade against what is held closes that holding first, at that side's price; the
rest opens a new one. If the event does not net, the total is the same, since a
YES and a NO together pay $1.

**Corrected 2026-12-28, on the first real read:** a settlement's counts include
sold contracts, and its payout covers only what was still held.

**Check (G4):** contracts, fees and realised profit are compared with Kalshi's
positions and settlements. A difference over 1 cent marks the bet and is counted
in the job's note. A scalar or postponed market counts at what Kalshi paid.
Totals are by settlement day, or the sale that closed it, in Chicago time.

## 7. How it works

- **Job `kalshi_account`,** every 5 minutes and at boot: new fills and
  settlements since the last ones stored (with an overlap), and current
  positions. The first run walks everything back through the archive endpoints.
  Repeats write nothing. With no key it idles and says so.
- **Each new market is described once** from Kalshi's public data: title, event,
  and for a combo its legs. If Kalshi doesn't state a combo's miss allowance it
  is stored as unknown, never as "all must win".
- **Matching to our tickets** is by the combo's market ticker in
  `kalshi_combo_links`. A match labels the bet and shows "Placed" on that ticket.
  It never writes to `commitments`, `parlay_placements` or any agent's record.
- **`db/110`:** `my_bet_fills` and `my_bet_settlements` (append-only,
  TRUNCATE-guarded, unique on Kalshi's id), `my_bet_positions` (the current
  state, replaced in place), `my_bet_markets` (written once). All `mode` = live,
  `is_test`, owner-only reads, no web writes, nothing for anon. Read functions
  return the page's totals and lists; the web does no money arithmetic.
- **Wags** gets a `my_bets` provider (totals and open bets), not a brief section.
- All SQL in `core/ledger.py`. No Claude calls and no new dependency.
- Failures go through `job_health` like every job: two in a row push once. A
  revoked key reads "Kalshi key refused", not a generic error.

## 8. Done when

- [ ] The key's scopes read back as `read` only, and a key with more is refused (test).
- [ ] No non-GET request and no path outside §4 can be signed (test; guard test green).
- [ ] Buys, early sales, partial sales, combos and scalar results give the right
      profit on worked examples (test).
- [ ] The owner compares the all-time list with the Kalshi app and it matches.
- [ ] A new bet shows up within about 5 minutes, and one from a ticket names it.
- [ ] Migration self-test and mutations, both suites, and the owner's phone check.

**Not verified until the first real read:** how far back `/portfolio/settlements`
goes, whether its `fee_cost` includes trading fees, and that a `read` key may
list its own scopes. If an old bet has no settlement row, the archived position's
realised profit less fees is used. If the scope check itself is refused, the job
stays off and I bring it back to the owner.

## 9. Left ready for steps 2 and 3

- The page lists bets by source, so screenshot bets join as a second source with
  their own table and the same totals.
- Combo legs and sides are stored, which is what the live tracker needs. The view
  key can't ask for Kalshi's cash-out quote. Step 3 can show our estimate and any
  public bid; whether parlays usually have one is still to be measured.

## 10. Making the key (after this is approved, built and live)

1. On kalshi.com, open your account's API keys page, as you did for the combo key.
2. Create a new key named `valemont-read`. **Tick `read` and nothing else.**
   If no permission choice is shown, stop: that key would have full access.
3. In Railway, project accomplished-heart, service valemont-agents, Variables, add
   `KALSHI_READ_KEY_ID` (the id) and `KALSHI_READ_PRIVATE_KEY` (the whole file,
   with its BEGIN and END lines). Leave the two `KALSHI_COMBO_` variables alone.
4. Not between 10:33–10:45 or 4:33–4:45 in Chicago: saving restarts the worker.
5. Delete the downloaded key file. Never paste the key into a chat.

## 11. The builder's calls (correct any)

- All Kalshi bets are included, not only sports, so the total is the whole account.
- Every 5 minutes, with no refresh button.
- The key is made last, so it never sits unused.
- Balance, deposits and withdrawals are left out entirely.
