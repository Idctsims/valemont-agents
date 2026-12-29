# Early-payout alerts: design

Status: **approved by the owner 2026-12-28** (mock: `apps/web/design-mocks/alerts-mock.html`), built the same day.
Builds on the live tracker (db/112, PR #200). Every figure below is made up.

## 1. Intent

A parlay can be worth many times its stake an hour before it loses. The owner
cashes out by hand in the Kalshi app and can't watch every bet all night. The
phone should say when a bet is worth a look, in time to act.

Kalshi has no house cash-out: selling means someone has a price posted, and on
most parlays nobody does. So the alert goes mostly by what the bet is worth.

## 2. Goals, non-goals, anti-goals

**Goals**
- G1. A push within about two minutes of a bet becoming worth a look.
- G2. The push alone is enough to decide whether to open the app: what the bet
  is worth, what was put in, whether Kalshi has a price, and what is still needed.
- G3. Few enough that each one gets read.
- G4. The record shows later whether cashing out at the alerts would have beaten holding.

**Non-goals**
- Selling, quoting or asking Kalshi for a price. The owner sells by hand.
- A live lock-screen widget: iOS allows those only to native apps.
- Alerts that a bet is going badly. By then there is little left to sell.

**Anti-goals**
- Telling the owner to sell. On average, a bet held to the end returns what it is
  worth; selling for less costs money and buys certainty. The alert says both
  numbers and leaves the choice.
- A number shown as Kalshi's when it is our estimate.

## 3. Approaches

| | How | Trade-off |
|---|---|---|
| A. Offers only | Push when Kalshi has a good price posted | Every alert can be acted on at once, but most bets never get one |
| B. Worth only | Push when the bet's worth passes a multiple of the stake | Catches every bet; never says a rare good offer has appeared |
| **C. Both (recommended)** | B, plus A when a price is posted | Two kinds of push to word clearly |

## 4. When it pushes

Only for open bets, only while one of their games is under way, or within 15
minutes of its last leg coming in (often the moment a bet's worth jumps).

**Worth a look.** The bet is worth at least **3 times** what was put in, and at
least **$3**. Again at 6 times and 12 times. Each step once per bet, ever, so
three at most. A bet that jumps past two steps at once gets one push.

**A good offer.** Kalshi's posted price, after its fee and for the whole bet, is
at least **85%** of what the bet is worth and at least **twice** what was put in.
Once per bet, then again only if the offer grows by half.

**Guards**
- Two pricings in a row must agree (about two minutes), so one odd price never pushes.
- Nothing when the bet can't be priced.
- At most 8 pushes a night, offers first. None from 1 AM to 8 AM Chicago.
- A bet already past a step when this goes live is marked as passed, not pushed.
- A bet already won or lost never pushes.

## 5. What it says

```
Your $24.10 bet is 28% to win
Worth about $6.75. You put in $1.00. No offer on Kalshi yet.
Needs: Devin Booker 25+ points (19 so far), Minnesota to win.
```
```
Kalshi will pay $6.10 now
Your $24.10 bet is worth about $6.75. You put in $1.00.
```

At most two legs are named, the least likely first, then "and 3 more". The
"19 so far" comes from ESPN's box score, read only when an alert is going out;
without it the alert goes out without the count. Tapping
opens that bet's page, on "Cash out or hold". A later push about the same bet
replaces the earlier one on the lock screen.

"No offer yet" leads to the same step as the page: tap Sell in the Kalshi app to
get a price, then compare.

The dollar amounts show on the lock screen.

## 6. Settings

On My Bets, one row, "Cash-out alerts": **Off, 2x, 3x, 5x**. It sets the first
step; the next two double it. Default 3x. Nothing else is adjustable.

## 7. Did the alerts help?

Each alert keeps what the bet was worth and what Kalshi offered at that moment.
Once enough of those bets have finished, My Bets can say "Selling at the alerts
would have returned $X; holding returned $Y". It uses real offers only, and says
how many alerts had one. The line itself belongs to step 3, insights.

## 8. How it is built

- The `bets_live` job already prices every open bet each minute. The alert check
  runs there, after the save, as its own pure function. A failed push is logged,
  retried on the next run, and never stops the pricing.
- Pushes go through `core/push.py`, which records them in `notifications`.
- db/113: `my_bet_alerts` (append-only; one row per bet, kind and step; worth,
  offer, chance, notification) and `my_bet_alert_settings` (one row; the owner may
  change only the step). RLS as in db/112. Real and test rows never mix.
- A price and an offer that arrive together are one push (the offer's), and both
  are written down. A push no phone received is tried again five minutes later.
- No Kalshi key is read and no path is added.

## 9. Checks

- Unit: each step once; two in a row; a jump past two steps; the offer rule; the
  nightly cap; the quiet hours; a restart; already past at launch; no price; the wording.
- db/113: self-test and mutations on a scratch database, then the live suite.
- One test push to the owner's phone before the first real one.

## 10. Calls made here, for the owner to change

3x and $3 to start; 85% for a good offer; 8 a night; quiet from 1 to 8 AM;
amounts shown on the lock screen.
