-- db/111_my_bets_redesign.sql
--
-- My Bets redesigned (owner-approved mock, 2026-12-28:
-- apps/web/design-mocks/my-bets-mock.html). REAL money, read only, as db/110.
--
--   my_bet_legs          one row per market a bet stands on (a combo's legs, or
--     the single market itself): Kalshi's title, how it settled and the final
--     figure. The worker fills it in; a result, once written, never changes.
--   my_bets_home(tests, show, limit)  the page: rolling 7 / 30 days and all
--     time, one row a day for the chart, what stands out, the open bets in
--     full, and finished bets by whole days (each with its legs counted).
--   my_bet_detail(ticker, tests)      one bet: its legs, results and games.
--   my_bet_json          db/110's, with a leg's words from my_bet_legs when the
--     bet's own row has none (Wags reads it). Nothing else in db/110 changes;
--     my_bets_page stays for the page deployed before this one.
--
-- A leg hit when its market settled on the side taken; 'scalar' (a fair price,
-- a cancelled game) is neither. cash = sold early, or lost at the end but ahead
-- because part was sold. Every sum is the database's.
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

-- ===================================================================== 1. the legs
CREATE TABLE IF NOT EXISTS my_bet_legs (
    id            BIGSERIAL    PRIMARY KEY,
    ticker        TEXT         NOT NULL UNIQUE CHECK (length(ticker) BETWEEN 1 AND 200),
    event_ticker  TEXT         CHECK (event_ticker IS NULL OR length(event_ticker) BETWEEN 1 AND 160),
    title         TEXT         CHECK (title IS NULL OR length(title) BETWEEN 1 AND 500),
    game          TEXT         CHECK (game IS NULL OR length(game) <= 500),
    result        TEXT         CHECK (result IS NULL OR result IN ('yes', 'no', 'scalar')),
    final         TEXT         CHECK (final IS NULL OR length(final) BETWEEN 1 AND 300),
    settled_at    TIMESTAMPTZ,
    asked_at      TIMESTAMPTZ,
    is_test       BOOLEAN      NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT my_bet_legs_test CHECK (is_test = (ticker LIKE 'E2E-%')),
    CONSTRAINT my_bet_legs_settled CHECK (result IS NOT NULL OR (final IS NULL AND settled_at IS NULL))
);
CREATE INDEX IF NOT EXISTS my_bet_legs_due ON my_bet_legs (asked_at NULLS FIRST) WHERE result IS NULL;
COMMENT ON TABLE public.my_bet_legs IS
    'Each market the owner''s bets stand on, from Kalshi''s public data: title, game ('''' = Kalshi names none), and '
    'how it settled. result is written once and never changes; asked_at is the worker''s last look. db/111.';

CREATE OR REPLACE FUNCTION public.my_bet_legs_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.ticker <> OLD.ticker OR NEW.is_test <> OLD.is_test THEN
        RAISE EXCEPTION 'my_bet_legs: a leg keeps its market';
    END IF;
    IF OLD.result IS NOT NULL
       AND (NEW.result, NEW.final, NEW.settled_at) IS DISTINCT FROM (OLD.result, OLD.final, OLD.settled_at) THEN
        RAISE EXCEPTION 'my_bet_legs: % has settled and does not change', OLD.ticker;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS my_bet_legs_guard ON my_bet_legs;
CREATE TRIGGER my_bet_legs_guard BEFORE UPDATE ON my_bet_legs FOR EACH ROW EXECUTE FUNCTION public.my_bet_legs_guard();
DROP TRIGGER IF EXISTS my_bet_legs_no_delete ON my_bet_legs;
CREATE TRIGGER my_bet_legs_no_delete BEFORE DELETE ON my_bet_legs FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS my_bet_legs_no_truncate ON my_bet_legs;
CREATE TRIGGER my_bet_legs_no_truncate BEFORE TRUNCATE ON my_bet_legs
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

ALTER TABLE my_bet_legs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON my_bet_legs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE my_bet_legs_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON my_bet_legs TO authenticated, valemont_readonly;
DROP POLICY IF EXISTS my_bet_legs_owner_read ON my_bet_legs;
CREATE POLICY my_bet_legs_owner_read ON my_bet_legs FOR SELECT TO authenticated USING ((SELECT public.is_owner()));

-- The markets already named.
INSERT INTO my_bet_legs (ticker, event_ticker, is_test)
SELECT DISTINCT ON (x.m) x.m, x.e, x.m LIKE 'E2E-%' FROM (
    SELECT l ->> 'm' AS m, l ->> 'e' AS e FROM my_bet_markets k, jsonb_array_elements(k.legs) l
    UNION ALL SELECT k.ticker, k.event_ticker FROM my_bet_markets k WHERE NOT k.combo) x
 WHERE x.m IS NOT NULL ORDER BY x.m
ON CONFLICT (ticker) DO NOTHING;

-- ===================================================================== 2. the readers
-- db/110's, with each leg's words filled from my_bet_legs.
CREATE OR REPLACE FUNCTION public.my_bet_json(b public.my_bets)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT jsonb_strip_nulls(jsonb_build_object(
        'k', b.ticker, 'st', b.status, 's', b.side,
        't', m.title, 'l', CASE b.side WHEN 'yes' THEN m.yes_label WHEN 'no' THEN m.no_label END,
        'n', b.contracts, 'px', round(b.avg_price, 4), 'fees', round(b.fees, 2),
        'staked', round(b.staked, 2), 'back', round(b.got_back, 2), 'pl', round(b.profit, 2),
        'risk', CASE WHEN b.status = 'open' THEN round(b.at_risk, 2) END,
        'win', CASE WHEN b.status = 'open' THEN round(b.to_win, 2) END,
        'made', CASE WHEN b.status = 'open' AND b.got_back > 0 THEN round(b.realised, 2) END,
        'o', b.opened_at, 'c', b.closed_at, 'note', b.check_note,
        'combo', CASE WHEN m.combo THEN true END,
        'legs', CASE WHEN m.combo THEN (
                    SELECT coalesce(jsonb_agg(jsonb_build_object('m', x.l ->> 'm', 'e', x.l ->> 'e', 's', x.l ->> 's',
                                                  't', coalesce(x.l ->> 't', f.title),
                                                  'g', coalesce(x.l ->> 'g', nullif(f.game, ''))) ORDER BY x.i), '[]')
                      FROM jsonb_array_elements(m.legs) WITH ORDINALITY x (l, i)
                      LEFT JOIN public.my_bet_legs f ON f.ticker = x.l ->> 'm') END,
        'miss', CASE WHEN m.combo THEN m.misses_allowed END,
        'ticket', (SELECT jsonb_build_object(
                       'id', l.commitment_id, 'tier', CASE WHEN l.commitment_id IS NULL THEN 'target' ELSE c.payload ->> 'tier' END,
                       'd', (coalesce(c.committed_at, l.created_at) AT TIME ZONE 'America/Chicago')::date)
                     FROM public.kalshi_combo_links l LEFT JOIN public.commitments c ON c.id = l.commitment_id
                    WHERE l.combo_market_ticker = b.ticker AND l.status = 'answered'
                    ORDER BY l.created_at DESC, l.id DESC LIMIT 1)))
      FROM (SELECT 1) one LEFT JOIN public.my_bet_markets m ON m.ticker = b.ticker;
$$;

-- won, cash or lost: how the page sorts a finished bet.
CREATE OR REPLACE FUNCTION public.my_bet_group(p_status text, p_profit numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE WHEN p_status = 'open' THEN NULL
                WHEN p_status = 'sold' OR (p_status = 'lost' AND p_profit > 0) THEN 'cash'
                WHEN p_status = 'won' OR p_profit > 0 THEN 'won'
                ELSE 'lost' END;
$$;

-- One bet with its legs: {bet, legs, games}. A leg reads as the Parlays page's
-- (db/091): side, label, g (its Game Day id), sd, start, res (1 hit, 0 missed,
-- 0.5 neither), plus final and at (epoch seconds it settled).
CREATE OR REPLACE FUNCTION public.my_bet_detail(p_ticker text, p_tests boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH b AS (
        SELECT x.* FROM public.my_bets x WHERE x.ticker = p_ticker AND x.is_test = coalesce(p_tests, false)
    ), lg AS (
        SELECT x.i, x.l ->> 'm' AS m, x.l ->> 'e' AS e, x.l ->> 's' AS s, x.l ->> 't' AS t, x.l ->> 'g' AS g
          FROM b JOIN public.my_bet_markets k ON k.ticker = b.ticker
          CROSS JOIN LATERAL jsonb_array_elements(k.legs) WITH ORDINALITY x (l, i) WHERE k.combo
        UNION ALL
        SELECT 1, k.ticker, k.event_ticker, b.side, coalesce(k.yes_label, k.title), k.title
          FROM b JOIN public.my_bet_markets k ON k.ticker = b.ticker WHERE NOT k.combo
    ), ev AS (
        -- KXNBAAST-26DEC26DETCHI is on the game KXNBAGAME-26DEC26DETCHI: the same
        -- date and teams, and the same sport (NBA and NHL can share a date and codes).
        SELECT d.e, (SELECT se.id FROM public.sports_events se
                      WHERE se.kind = 'game' AND se.is_test = coalesce(p_tests, false)
                        AND split_part(se.kalshi_event_ticker, '-', 2) = split_part(d.e, '-', 2)
                        AND starts_with(split_part(d.e, '-', 1), regexp_replace(split_part(se.kalshi_event_ticker, '-', 1), 'GAME$', ''))
                      ORDER BY se.id LIMIT 1) AS sid
          FROM (SELECT DISTINCT e FROM lg WHERE split_part(e, '-', 2) <> '') d
    ), gk AS (
        SELECT se.id AS sid, se.starts_at,
               coalesce(ah.kalshi_code, se.participants->'home'->>'abbr') AS hk,
               coalesce(aa.kalshi_code, se.participants->'away'->>'abbr') AS ak,
               jsonb_strip_nulls(jsonb_build_object(
                   'lg', se.league, 'st', se.status, 'per', se.period, 'clk', se.clock, 'sc', se.score,
                   'start', extract(epoch FROM se.starts_at)::bigint,
                   'home', public.parlay_team(se.participants->'home'),
                   'away', public.parlay_team(se.participants->'away'))) AS j
          FROM public.sports_events se
          LEFT JOIN public.sports_team_aliases ah ON ah.league = se.league AND ah.espn_code = se.participants->'home'->>'abbr'
          LEFT JOIN public.sports_team_aliases aa ON aa.league = se.league AND aa.espn_code = se.participants->'away'->>'abbr'
         WHERE se.id IN (SELECT sid FROM ev WHERE sid IS NOT NULL)
    ), legs AS (
        SELECT lg.i, jsonb_strip_nulls(jsonb_build_object(
                   'm', lg.m, 'side', coalesce(lg.s, 'yes'), 'label', coalesce(f.title, lg.t, lg.m),
                   'gt', CASE WHEN ev.sid IS NULL THEN coalesce(nullif(f.game, ''), lg.g) END,
                   'gk', CASE WHEN ev.sid IS NULL AND split_part(lg.e, '-', 1) LIKE '%GAME' THEN lg.e END,
                   'g', ev.sid,
                   'sd', CASE WHEN c.home AND NOT c.away THEN 'home' WHEN c.away AND NOT c.home THEN 'away' END,
                   'start', extract(epoch FROM gk.starts_at)::bigint,
                   'res', CASE WHEN f.result IS NULL THEN NULL WHEN f.result = 'scalar' THEN 0.5
                               WHEN f.result = coalesce(lg.s, 'yes') THEN 1 ELSE 0 END,
                   'final', f.final, 'at', extract(epoch FROM f.settled_at)::bigint)) AS j
          FROM lg LEFT JOIN public.my_bet_legs f ON f.ticker = lg.m
          LEFT JOIN ev ON ev.e = lg.e LEFT JOIN gk ON gk.sid = ev.sid
          -- A market's own part starts with its team: DET, DET4 (a spread), DETCCUNNINGHAM2 (a player).
          CROSS JOIN LATERAL (SELECT starts_with(x.p, gk.hk) AS home, starts_with(x.p, gk.ak) AS away
                                FROM (SELECT split_part(regexp_replace(lg.m, '^E2E-', ''), '-', 3) AS p) x) c
    )
    SELECT jsonb_build_object(
        'bet', (public.my_bet_json(b.*::public.my_bets) - 'legs')
               || jsonb_strip_nulls(jsonb_build_object('g', public.my_bet_group(b.status, b.profit))),
        'legs', coalesce((SELECT jsonb_agg(l.j ORDER BY l.i) FROM legs l), '[]'),
        'games', coalesce((SELECT jsonb_object_agg(gk.sid::text, gk.j) FROM gk), '{}'))
      FROM b;
$$;

CREATE OR REPLACE FUNCTION public.my_bets_home(p_tests boolean DEFAULT false, p_show text DEFAULT 'all', p_limit integer DEFAULT 60)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH mine AS MATERIALIZED (
        SELECT b.*, public.my_bet_group(b.status, b.profit) AS grp,
               (b.closed_at AT TIME ZONE 'America/Chicago')::date AS d
          FROM public.my_bets b WHERE b.is_test = coalesce(p_tests, false)
    ), done AS MATERIALIZED (
        SELECT * FROM mine WHERE status <> 'open'
    ), tally AS MATERIALIZED (
        SELECT k.ticker, count(*) AS n, count(*) FILTER (WHERE f.result = l.j ->> 's') AS hit,
               count(*) FILTER (WHERE f.result IN ('yes', 'no') AND f.result <> l.j ->> 's') AS missed,
               bool_and(f.result IS NOT NULL) AS known, max(k.misses_allowed) AS allowed
          FROM public.my_bet_markets k CROSS JOIN LATERAL jsonb_array_elements(k.legs) l (j)
          LEFT JOIN public.my_bet_legs f ON f.ticker = l.j ->> 'm'
         WHERE k.combo AND k.is_test = coalesce(p_tests, false)
         GROUP BY k.ticker
    ), today AS (
        SELECT (now() AT TIME ZONE 'America/Chicago')::date AS d
    ), p (k, since) AS (
        SELECT 'week', today.d - 6 FROM today UNION ALL SELECT 'month', today.d - 29 FROM today
        UNION ALL SELECT 'all', '-infinity'::date
    ), byday AS (
        SELECT d, sum(profit) AS pl, max(profit) FILTER (WHERE profit > 0) AS up,
               count(*) OVER (ORDER BY d DESC) AS ord
          FROM done WHERE profit IS NOT NULL GROUP BY d
    ), shown AS (
        SELECT * FROM done WHERE coalesce(p_show, 'all') = 'all' OR grp = p_show
    ), pages AS (
        -- Whole days only: a day is listed when fewer than the limit come before it.
        SELECT d, coalesce(sum(count(*)) OVER (ORDER BY d DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
          FROM shown GROUP BY d
    ), days AS (
        SELECT s.d, round(coalesce(sum(s.profit), 0), 2) AS pl,
               count(*) FILTER (WHERE s.grp = 'lost') AS lost_n,
               round(coalesce(sum(s.profit) FILTER (WHERE s.grp = 'lost'), 0), 2) AS lost_pl,
               jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                   'k', s.ticker, 'g', s.grp, 'st', s.status, 's', s.side, 'staked', round(s.staked, 2),
                   'back', round(s.got_back, 2), 'pl', round(s.profit, 2), 'note', s.check_note,
                   'combo', CASE WHEN m.combo THEN true END, 't', m.title,
                   'l', CASE s.side WHEN 'yes' THEN m.yes_label WHEN 'no' THEN m.no_label END,
                   'n', t.n, 'hit', t.hit, 'missed', t.missed))
                   ORDER BY s.grp = 'lost', s.profit DESC NULLS LAST, t.missed NULLS LAST, s.ticker) AS bets
          FROM shown s JOIN pages g ON g.d = s.d AND g.before < least(greatest(coalesce(p_limit, 60), 1), 5000)
          LEFT JOIN public.my_bet_markets m ON m.ticker = s.ticker LEFT JOIN tally t ON t.ticker = s.ticker
         GROUP BY s.d
    )
    SELECT jsonb_build_object(
        'as_of', now(), 'today', (SELECT d FROM today),
        'state', (SELECT jsonb_strip_nulls(jsonb_build_object('s', s.status, 'why', s.detail, 'at', s.read_at))
                    FROM public.kalshi_account_state s),
        'totals', (SELECT jsonb_object_agg(t.k, t.j) FROM (
            SELECT p.k, jsonb_build_object(
                       'pl', round(coalesce(sum(x.profit), 0), 2), 'staked', round(coalesce(sum(x.staked), 0), 2),
                       'back', round(coalesce(sum(x.got_back), 0), 2), 'fees', round(coalesce(sum(x.fees), 0), 2),
                       'n', count(x.ticker), 'won', count(*) FILTER (WHERE x.profit > 0)) AS j
              FROM p LEFT JOIN done x ON x.profit IS NOT NULL AND x.d >= p.since GROUP BY p.k) t),
        'curve', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                      'd', c.d, 'pl', round(c.pl, 4), 'up', round(c.up, 2))) ORDER BY c.d), '[]') FROM byday c),
        'facts', (SELECT jsonb_strip_nulls(jsonb_build_object(
                      'near', (SELECT count(*) FROM done x JOIN tally t ON t.ticker = x.ticker
                                WHERE x.grp = 'lost' AND x.side = 'yes' AND t.known AND t.missed = coalesce(t.allowed, 0) + 1),
                      'near_of', (SELECT count(*) FROM done x JOIN tally t ON t.ticker = x.ticker
                                   WHERE x.grp = 'lost' AND x.side = 'yes' AND t.known),
                      'cash_n', (SELECT count(*) FROM done x WHERE x.grp = 'cash' AND x.profit IS NOT NULL),
                      'cash_pl', (SELECT round(coalesce(sum(x.profit), 0), 2) FROM done x WHERE x.grp = 'cash'),
                      'best', (SELECT jsonb_strip_nulls(jsonb_build_object('k', x.ticker, 'pl', round(x.profit, 2), 'n', t.n))
                                 FROM done x LEFT JOIN tally t ON t.ticker = x.ticker WHERE x.profit > 0
                                ORDER BY x.profit DESC, x.ticker LIMIT 1),
                      'fees', (SELECT round(coalesce(sum(x.fees), 0), 2) FROM done x)))),
        'counts', (SELECT jsonb_build_object('all', count(*), 'won', count(*) FILTER (WHERE grp = 'won'),
                       'cash', count(*) FILTER (WHERE grp = 'cash'), 'lost', count(*) FILTER (WHERE grp = 'lost')) FROM done),
        'risk', (SELECT round(coalesce(sum(x.at_risk), 0), 2) FROM mine x WHERE x.status = 'open'),
        'open', (SELECT coalesce(jsonb_agg(public.my_bet_detail(x.ticker, p_tests) ORDER BY x.opened_at DESC NULLS LAST, x.ticker), '[]')
                   FROM (SELECT * FROM mine WHERE status = 'open' ORDER BY opened_at DESC NULLS LAST, ticker LIMIT 40) x),
        'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('d', y.d, 'pl', y.pl, 'lost_n', y.lost_n, 'lost_pl', y.lost_pl,
                                     'bets', y.bets) ORDER BY y.d DESC), '[]') FROM days y),
        'checks', (SELECT count(*) FROM mine x WHERE x.check_note IS NOT NULL),
        'uncounted', (SELECT count(*) FROM done x WHERE x.profit IS NULL),
        'more', (SELECT count(*) FROM pages) > (SELECT count(*) FROM days));
$$;

-- ===================================================================== 3. the e2e fixture
-- db/110's five bets, and how their legs settled.
CREATE OR REPLACE FUNCTION public.add_test_my_bet_legs(p_marker text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n int;
BEGIN
    v_n := public.add_test_my_bets(p_marker);      -- refuses anyone but the owner with the marker
    INSERT INTO public.my_bet_legs (ticker, event_ticker, title, game, result, final, settled_at, is_test)
    VALUES ('E2E-L1', 'E2E-G1', 'Test Lakers wins', 'Test Lakers at Test Suns', 'no', '101-109', now(), true),
           ('E2E-L2', 'E2E-G2', 'Test Chiefs wins', 'Test Chiefs at Test Bills', NULL, NULL, NULL, true),
           ('E2E-L3', 'E2E-G3', 'Test Player: 25+ points', '', NULL, NULL, NULL, true),
           ('E2E-SOLD', 'E2E-G2', 'Test Chiefs wins', 'Test Chiefs at Test Bills', 'no', NULL, now(), true),
           ('E2E-WON', 'E2E-G1', 'Test Lakers wins', 'Test Lakers at Test Suns', 'yes', NULL, now(), true)
    ON CONFLICT (ticker) DO UPDATE SET title = EXCLUDED.title, game = EXCLUDED.game;
    RETURN v_n;
END;
$$;

-- ===================================================================== 4. access
REVOKE ALL ON FUNCTION public.my_bet_legs_guard()                          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_bet_json(public.my_bets)                  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_bet_group(text, numeric)                  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_bet_detail(text, boolean)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_bets_home(boolean, text, integer)         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_test_my_bet_legs(text)                   FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_bet_json(public.my_bets), public.my_bet_group(text, numeric),
    public.my_bet_detail(text, boolean), public.my_bets_home(boolean, text, integer) TO authenticated, valemont_readonly;
GRANT EXECUTE ON FUNCTION public.add_test_my_bet_legs(text) TO authenticated;

INSERT INTO migration_log (name) VALUES ('111_my_bets_redesign')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== 5. self-test
-- Run on paste, rolled back ('selftest-rollback').
DO $$
DECLARE
    v_today date := (now() AT TIME ZONE 'America/Chicago')::date;
    v_f0    jsonb;
    v_p     jsonb;
    v_x     jsonb;
    v_t     text;
    v_sid   bigint;
    v_nhl   bigint;
BEGIN
    BEGIN
        v_f0 := public.my_bets_home(false) - 'as_of';
        UPDATE public.my_bets SET side = NULL, profit = 0, at_risk = 0, staked = 0, got_back = 0, fees = 0, realised = 0, status = 'settled',
               closed_at = '2001-01-01', check_note = NULL WHERE is_test;
        DELETE FROM public.sports_events WHERE espn_id LIKE 'e2e-st111-%';

        -- ------------------------------------------------ 1. the legs' rules
        INSERT INTO public.my_bet_legs (ticker, event_ticker, title, result, final, settled_at, is_test) VALUES
            ('E2E-KXNBAAST-26DEC26ZZAZZB-ZZAP1', 'KXNBAAST-26DEC26ZZAZZB', 'P One: 6+ assists', 'yes', '7', '2026-12-27 03:00+00', true),
            ('E2E-KXNBASPREAD-26DEC26ZZAZZB-ZZB11', 'KXNBAGAME-26DEC26ZZAZZB', 'B wins', 'no', NULL, '2026-12-27 04:00+00', true),
            ('E2E-ST-SCALAR', 'KXEPLGAME-26DEC27QQQRRR', 'Q wins', 'scalar', 'Cancelled', now(), true),
            ('E2E-ST-OPEN', 'KXEPLTOTAL-26DEC27QQQRRR', 'Over 1.5 goals', NULL, NULL, NULL, true);
        FOREACH v_t IN ARRAY ARRAY[
            'UPDATE public.my_bet_legs SET result = ''no'' WHERE ticker = ''E2E-ST-SCALAR''',
            'UPDATE public.my_bet_legs SET final = ''x'' WHERE ticker = ''E2E-ST-SCALAR''',
            'UPDATE public.my_bet_legs SET settled_at = NULL WHERE ticker = ''E2E-ST-SCALAR''',
            'UPDATE public.my_bet_legs SET ticker = ''E2E-Y'' WHERE ticker = ''E2E-ST-OPEN''',
            'DELETE FROM public.my_bet_legs WHERE ticker = ''E2E-ST-OPEN''', 'TRUNCATE public.my_bet_legs'] LOOP
            BEGIN
                EXECUTE v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: accepted: %', v_t;
            EXCEPTION WHEN raise_exception THEN
                IF SQLERRM LIKE 'SELFTEST FAILED%' THEN RAISE; END IF;
            END;
        END LOOP;
        FOREACH v_t IN ARRAY ARRAY['(''E2E-Z'', NULL, ''7'', true)', '(''E2E-Z'', ''maybe'', NULL, true)', '(''E2E-Z'', NULL, NULL, false)'] LOOP
            BEGIN
                EXECUTE 'INSERT INTO public.my_bet_legs (ticker, result, final, is_test) VALUES ' || v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: my_bet_legs accepted %', v_t;
            EXCEPTION WHEN check_violation THEN NULL;
            END;
        END LOOP;
        UPDATE public.my_bet_legs SET asked_at = now(), title = 'Q wins again' WHERE ticker = 'E2E-ST-SCALAR';   -- allowed

        -- ------------------------------------------------ 2. the groups
        IF (SELECT array_agg(public.my_bet_group(s, p) ORDER BY i) FROM (VALUES
                (1, 'open', NULL::numeric), (2, 'sold', -1), (3, 'lost', 1), (4, 'lost', -1), (5, 'won', NULL), (6, 'settled', 2),
                (7, 'settled', 0), (8, 'settled', NULL)) v (i, s, p))
           IS DISTINCT FROM ARRAY[NULL, 'cash', 'cash', 'lost', 'won', 'won', 'lost', 'lost'] THEN
            RAISE EXCEPTION 'SELFTEST FAILED: groups';
        END IF;

        -- ------------------------------------------------ 3. one bet: its legs, results and the right game
        INSERT INTO public.sports_events (league, espn_id, kind, event_name, home, away, espn_status, content_hash, starts_at, status, participants, is_test,
                                          kalshi_event_ticker, link_method, link_state)
        VALUES ('nhl', 'e2e-st111-nhl', 'game', 'nhl', 'B', 'A', 'STATUS_FINAL', repeat('a', 32), now(), 'final', '{"home":{"abbr":"ZZB"},"away":{"abbr":"ZZA"}}', true,
                'KXNHLGAME-26DEC26ZZAZZB', 'team_pair', 'linked') RETURNING id INTO v_nhl;
        INSERT INTO public.sports_events (league, espn_id, kind, event_name, home, away, espn_status, content_hash, starts_at, status, participants, is_test,
                                          kalshi_event_ticker, link_method, link_state)
        VALUES ('nba', 'e2e-st111-nba', 'game', 'nba', 'B', 'A', 'STATUS_FINAL', repeat('a', 32), now(), 'final', '{"home":{"abbr":"ZZB"},"away":{"abbr":"ZZA"}}', true,
                'KXNBAGAME-26DEC26ZZAZZB', 'team_pair', 'linked') RETURNING id INTO v_sid;
        INSERT INTO public.my_bet_markets (ticker, title, yes_label, no_label, combo, legs, misses_allowed, is_test) VALUES
            ('E2E-ST1', NULL, NULL, NULL, true, '[{"m":"E2E-KXNBAAST-26DEC26ZZAZZB-ZZAP1","e":"KXNBAAST-26DEC26ZZAZZB","s":"yes"},{"m":"E2E-KXNBASPREAD-26DEC26ZZAZZB-ZZB11","e":"KXNBAGAME-26DEC26ZZAZZB","s":"yes"}]', 0, true),
            ('E2E-ST2', NULL, NULL, NULL, true, '[{"m":"E2E-ST-SCALAR","e":"KXEPLGAME-26DEC27QQQRRR","s":"yes","g":"Q vs R"},{"m":"E2E-KXNBASPREAD-26DEC26ZZAZZB-ZZB11","e":"KXNBAGAME-26DEC26ZZAZZB","s":"no"},{"m":"E2E-ST-OPEN","e":"KXEPLTOTAL-26DEC27QQQRRR","s":"yes","t":"Own words"}]', NULL, true),
            ('E2E-ST5', NULL, NULL, NULL, true, '[{"m":"E2E-KXNBAAST-26DEC26ZZAZZB-ZZAP1","e":"KXNBAAST-26DEC26ZZAZZB","s":"no"},{"m":"E2E-KXNBASPREAD-26DEC26ZZAZZB-ZZB11","e":"KXNBAGAME-26DEC26ZZAZZB","s":"yes"}]', 0, true),
            ('E2E-ST3', 'A at B', 'B', 'B', false, '[]', NULL, true);
        INSERT INTO public.my_bets (ticker, side, status, contracts, avg_price, staked, fees, got_back, realised, profit,
                                    at_risk, to_win, opened_at, closed_at, check_note, is_test) VALUES
            ('E2E-ST1', 'yes', 'lost', 10, .1, 1.10, .10, 0, -1.10, -1.10, 0, 0, now(), v_today::timestamp AT TIME ZONE 'America/Chicago', NULL, true),
            ('E2E-ST2', 'yes', 'open', 10, .1, 1, 0, 0, 0, NULL, 1, 10, now(), NULL, NULL, true),
            ('E2E-ST3', 'no', 'won', 10, .1, 1, .05, 10, 9, 9, 0, 0, now(), v_today::timestamp AT TIME ZONE 'America/Chicago', NULL, true),
            ('E2E-ST4', 'yes', 'sold', 10, .1, 2, 0, 5.555, 3.555, 3.555, 0, 0, now(), (v_today - 6)::timestamp AT TIME ZONE 'America/Chicago', NULL, true),
            ('E2E-ST5', 'yes', 'lost', 10, .1, 3, 0, 0, -3, -3, 0, 0, now(), (v_today - 7)::timestamp AT TIME ZONE 'America/Chicago', NULL, true),
            ('E2E-ST6', 'yes', 'sold', 10, .1, 4, 0, 3, -1, -1, 0, 0, now(), (v_today - 30)::timestamp AT TIME ZONE 'America/Chicago', NULL, true),
            ('E2E-ST7', 'yes', 'won', 10, .1, 4, 0, 99, 0, NULL, 0, 0, now(), now(), 'unexplained', true);
        v_p := public.my_bet_detail('E2E-ST1', true);
        IF (v_p #>> '{legs,0,g}')::bigint IS DISTINCT FROM v_sid OR (v_p #>> '{legs,0,res}')::numeric <> 1 OR v_p #>> '{legs,0,final}' <> '7'
           OR v_p #>> '{legs,0,sd}' IS DISTINCT FROM 'away' OR v_p #>> '{legs,1,sd}' IS DISTINCT FROM 'home' OR (v_p #>> '{legs,1,res}')::numeric <> 0
           OR v_p #>> '{legs,0,label}' <> 'P One: 6+ assists' OR (v_p #>> '{legs,0,at}')::bigint <> 1798340400
           OR v_p #>> '{bet,g}' <> 'lost' OR v_p -> 'bet' ? 'legs' OR v_p #>> ARRAY['games', v_sid::text, 'lg'] <> 'nba'
           OR v_p -> 'games' ? v_nhl::text THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a lost bet reads %', v_p;
        END IF;
        v_p := public.my_bet_detail('E2E-ST2', true);
        IF (v_p #>> '{legs,0,res}')::numeric <> 0.5 OR (v_p #>> '{legs,1,res}')::numeric <> 1 OR v_p #> '{legs,2}' ? 'res'
           OR v_p #>> '{legs,0,gt}' <> 'Q vs R' OR v_p #>> '{legs,0,gk}' <> 'KXEPLGAME-26DEC27QQQRRR' OR v_p #> '{legs,2}' ? 'gk'
           OR v_p #>> '{legs,2,label}' <> 'Over 1.5 goals' OR v_p -> 'bet' ? 'g' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an open bet reads %', v_p;
        END IF;
        v_p := public.my_bet_detail('E2E-ST3', true);
        IF jsonb_array_length(v_p -> 'legs') <> 1 OR v_p #>> '{legs,0,side}' <> 'no' OR v_p #>> '{legs,0,label}' <> 'B' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a single bet reads %', v_p;
        END IF;
        IF public.my_bet_detail('E2E-ST1', false) IS NOT NULL OR public.my_bet_detail('E2E-NONE', true) IS NOT NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a test bet read as real';
        END IF;
        SELECT public.my_bet_json(b) INTO v_x FROM public.my_bets b WHERE b.ticker = 'E2E-ST2';
        IF v_x #>> '{legs,0,t}' IS DISTINCT FROM 'Q wins again' OR v_x #>> '{legs,2,t}' IS DISTINCT FROM 'Own words' OR v_x #>> '{legs,0,g}' IS DISTINCT FROM 'Q vs R' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: Wags reads %', v_x;
        END IF;

        -- ------------------------------------------------ 4. the page
        v_p := public.my_bets_home(true, 'all', 5000);
        IF (v_p #>> '{totals,week,pl}')::numeric <> 11.46 OR (v_p #>> '{totals,week,n}')::int <> 3 OR (v_p #>> '{totals,week,won}')::int <> 2
           OR (v_p #>> '{totals,month,pl}')::numeric <> 8.46 OR (v_p #>> '{totals,all,pl}')::numeric <> 7.46
           OR (v_p #>> '{totals,all,staked}')::numeric <> 11.10 OR (v_p #>> '{totals,all,back}')::numeric <> 18.56
           OR (v_p #>> '{totals,all,fees}')::numeric <> 0.15 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: totals %', v_p -> 'totals';
        END IF;
        SELECT jsonb_agg(c - 'd') INTO v_x FROM jsonb_array_elements(v_p -> 'curve') c WHERE (c ->> 'd')::date > '2001-01-02';
        IF v_x <> '[{"pl":-1.0000},{"pl":-3.0000},{"pl":3.5550,"up":3.56},{"pl":7.9000,"up":9.00}]'::jsonb THEN
            RAISE EXCEPTION 'SELFTEST FAILED: curve %', v_x;
        END IF;
        IF (v_p #>> '{facts,near}')::int <> 1 OR (v_p #>> '{facts,near_of}')::int <> 2 OR (v_p #>> '{facts,cash_n}')::int <> 2 OR (v_p #>> '{facts,cash_pl}')::numeric <> 2.56
           OR v_p #>> '{facts,best,k}' <> 'E2E-ST3' OR (v_p #>> '{facts,best,pl}')::numeric <> 9 OR (v_p #>> '{facts,fees}')::numeric <> 0.15
           OR (v_p #>> '{counts,cash}')::int <> 2 OR (v_p #>> '{counts,won}')::int <> 2 OR (v_p #>> '{risk}')::numeric <> 1
           OR (v_p ->> 'checks')::int <> 1 OR (v_p ->> 'uncounted')::int <> 1 OR (v_p ->> 'more')::boolean
           OR jsonb_array_length(v_p -> 'open') <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: facts % counts % risk %', v_p -> 'facts', v_p -> 'counts', v_p -> 'risk';
        END IF;
        SELECT b INTO v_x FROM jsonb_array_elements(v_p -> 'days') y, jsonb_array_elements(y -> 'bets') b WHERE b ->> 'k' = 'E2E-ST5';
        IF (v_x ->> 'hit')::int IS DISTINCT FROM 0 OR (v_x ->> 'missed')::int IS DISTINCT FROM 2 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: two misses read %', v_x;
        END IF;
        v_x := v_p #> '{days,0}';
        IF (v_x ->> 'pl')::numeric <> 7.90 OR (v_x ->> 'lost_n')::int <> 1 OR (v_x ->> 'lost_pl')::numeric <> -1.10
           OR v_x #>> '{bets,0,k}' <> 'E2E-ST3' OR v_x #>> '{bets,2,k}' <> 'E2E-ST1' OR (v_x #>> '{bets,2,n}')::int <> 2
           OR (v_x #>> '{bets,2,hit}')::int <> 1 OR (v_x #>> '{bets,2,missed}')::int <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: today reads %', v_x;
        END IF;
        v_p := public.my_bets_home(true, 'all', 1);
        IF jsonb_array_length(v_p -> 'days') <> 1 OR jsonb_array_length(v_p #> '{days,0,bets}') <> 3 OR NOT (v_p ->> 'more')::boolean THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a day was cut: %', v_p -> 'days';
        END IF;
        v_p := public.my_bets_home(true, 'cash', 5000);
        IF jsonb_array_length(v_p -> 'days') <> 2 OR (v_p #>> '{days,0,pl}')::numeric <> 3.56 OR (v_p #>> '{counts,won}')::int <> 2 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: cash-outs only: %', v_p -> 'days';
        END IF;

        -- ------------------------------------------------ 5. real and test never meet
        IF (public.my_bets_home(false) - 'as_of') IS DISTINCT FROM v_f0 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: test rows changed the real page';
        END IF;
        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN RAISE; END IF;
    END;
    RAISE NOTICE '111 self-test passed (rolled back)';
END;
$$;
