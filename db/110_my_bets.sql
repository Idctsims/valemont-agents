-- db/110_my_bets.sql
--
-- My Bets, with Kalshi connected (owner, 2026-12-28;
-- docs/superpowers/specs/2026-12-28-my-bets-kalshi-design.md). REAL money the
-- owner placed by hand, read from the owner's account with a view-only key.
-- Nothing here bets, and nothing touches a commitment or an agent's record.
--
--   my_bet_fills          append-only, TRUNCATE-guarded: each trade as Kalshi
--     gave it (its fill id is the key, so a repeat is refused).
--   my_bet_settlements    append-only, TRUNCATE-guarded: each settled market.
--   my_bet_markets        written once per market: its title, sides and, for a
--     combo, its legs. misses_allowed NULL = Kalshi does not say; never "all".
--   my_bets               one row per market, worked out by the worker from the
--     rows above (venues/kalshi/bets.py) and replaced in place. profit is NULL
--     while a bet is open, or when its trades do not explain what Kalshi says.
--   kalshi_account_state  one row: is Kalshi connected, when it was last read.
--
--   my_bets_page(tests, limit)  the page: totals (week from Monday, month, all;
--     Chicago), open bets, settled days. Totals count only bets with a profit.
--   my_bets_placed(ids)         which of these tickets the owner really holds.
--   ctx_my_bets()               Wags (provider `my_bets`; not a brief section).
--
-- Every row is mode 'live'. Test rows have an E2E- ticker, and a reader returns
-- either the real rows or the test rows, never both.
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

-- ===================================================================== 1. the tables
CREATE TABLE IF NOT EXISTS my_bet_fills (
    id          BIGSERIAL      PRIMARY KEY,
    fill_id     TEXT           NOT NULL UNIQUE CHECK (length(fill_id) BETWEEN 1 AND 100),
    ticker      TEXT           NOT NULL CHECK (length(ticker) BETWEEN 1 AND 200),
    side        TEXT           NOT NULL CHECK (side IN ('yes', 'no')),
    count       NUMERIC(14, 2) NOT NULL CHECK (count >= 0),
    yes_price   NUMERIC(9, 6)  NOT NULL CHECK (yes_price BETWEEN 0 AND 1),
    no_price    NUMERIC(9, 6)  NOT NULL CHECK (no_price BETWEEN 0 AND 1),
    fee         NUMERIC(14, 6) NOT NULL,
    filled_at   TIMESTAMPTZ    NOT NULL,
    mode        TEXT           NOT NULL DEFAULT 'live' CHECK (mode = 'live'),
    is_test     BOOLEAN        NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT my_bet_fills_test CHECK (is_test = (ticker LIKE 'E2E-%'))
);
CREATE INDEX IF NOT EXISTS my_bet_fills_ticker ON my_bet_fills (ticker, filled_at);
COMMENT ON TABLE public.my_bet_fills IS
    'The owner''s own Kalshi trades, as Kalshi gave them. side is the direction only: selling YES and buying NO '
    'are both no. Append-only. Real money. db/110.';

CREATE TABLE IF NOT EXISTS my_bet_settlements (
    id          BIGSERIAL      PRIMARY KEY,
    ticker      TEXT           NOT NULL UNIQUE CHECK (length(ticker) BETWEEN 1 AND 200),
    result      TEXT           NOT NULL CHECK (result IN ('yes', 'no', 'scalar', '')),
    yes_count   NUMERIC(14, 2) NOT NULL CHECK (yes_count >= 0),
    no_count    NUMERIC(14, 2) NOT NULL CHECK (no_count >= 0),
    revenue     NUMERIC(14, 6) NOT NULL CHECK (revenue >= 0),
    fee_cost    NUMERIC(14, 6),
    settled_at  TIMESTAMPTZ    NOT NULL,
    mode        TEXT           NOT NULL DEFAULT 'live' CHECK (mode = 'live'),
    is_test     BOOLEAN        NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT my_bet_settlements_test CHECK (is_test = (ticker LIKE 'E2E-%'))
);
COMMENT ON TABLE public.my_bet_settlements IS
    'What Kalshi paid the owner on each settled market. fee_cost is kept as given and used for nothing. '
    'Append-only. Real money. db/110.';

CREATE TABLE IF NOT EXISTS my_bet_markets (
    id              BIGSERIAL    PRIMARY KEY,
    ticker          TEXT         NOT NULL UNIQUE CHECK (length(ticker) BETWEEN 1 AND 200),
    event_ticker    TEXT         CHECK (event_ticker IS NULL OR length(event_ticker) BETWEEN 1 AND 160),
    title           TEXT         CHECK (title IS NULL OR length(title) BETWEEN 1 AND 500),
    yes_label       TEXT         CHECK (yes_label IS NULL OR length(yes_label) BETWEEN 1 AND 500),
    no_label        TEXT         CHECK (no_label IS NULL OR length(no_label) BETWEEN 1 AND 500),
    combo           BOOLEAN      NOT NULL DEFAULT false,
    legs            JSONB        NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(legs) = 'array'),
    misses_allowed  SMALLINT     CHECK (misses_allowed IS NULL OR misses_allowed BETWEEN 0 AND 100),
    is_test         BOOLEAN      NOT NULL DEFAULT false,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT my_bet_markets_test CHECK (is_test = (ticker LIKE 'E2E-%')),
    CONSTRAINT my_bet_markets_legs CHECK (combo OR (legs = '[]'::jsonb AND misses_allowed IS NULL))
);
COMMENT ON TABLE public.my_bet_markets IS
    'What each market on the owner''s account is: written once from Kalshi''s public data. legs [{m, e, s, t, g}]: '
    'market, event, side, words, game. Kalshi words both sides alike, so a reader always shows the side. misses_allowed NULL on a combo = Kalshi does not say. db/110.';

CREATE TABLE IF NOT EXISTS my_bets (
    id          BIGSERIAL      PRIMARY KEY,
    ticker      TEXT           NOT NULL UNIQUE CHECK (length(ticker) BETWEEN 1 AND 200),
    source      TEXT           NOT NULL DEFAULT 'kalshi' CHECK (source = 'kalshi'),
    side        TEXT           CHECK (side IS NULL OR side IN ('yes', 'no')),
    status      TEXT           NOT NULL CHECK (status IN ('open', 'sold', 'won', 'lost', 'settled')),
    contracts   NUMERIC(14, 2) NOT NULL CHECK (contracts >= 0),
    avg_price   NUMERIC(9, 6)  CHECK (avg_price IS NULL OR avg_price BETWEEN 0 AND 1),
    staked      NUMERIC(14, 6) NOT NULL,
    fees        NUMERIC(14, 6) NOT NULL,
    got_back    NUMERIC(14, 6) NOT NULL,
    realised    NUMERIC(14, 6) NOT NULL,
    profit      NUMERIC(14, 6),
    at_risk     NUMERIC(14, 6) NOT NULL,
    to_win      NUMERIC(14, 6) NOT NULL,
    opened_at   TIMESTAMPTZ,
    closed_at   TIMESTAMPTZ,
    check_note  TEXT           CHECK (check_note IS NULL OR length(check_note) BETWEEN 1 AND 300),
    mode        TEXT           NOT NULL DEFAULT 'live' CHECK (mode = 'live'),
    is_test     BOOLEAN        NOT NULL DEFAULT false,
    updated_at  TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT my_bets_test CHECK (is_test = (ticker LIKE 'E2E-%')),
    CONSTRAINT my_bets_over CHECK ((status = 'open') = (closed_at IS NULL)),
    CONSTRAINT my_bets_open CHECK (status <> 'open' OR profit IS NULL),
    CONSTRAINT my_bets_unexplained CHECK (status = 'open' OR profit IS NOT NULL OR check_note IS NOT NULL),
    CONSTRAINT my_bets_adds_up CHECK (profit IS NULL OR abs(profit - (got_back - staked)) <= 0.00001)
);
CREATE INDEX IF NOT EXISTS my_bets_closed ON my_bets (closed_at DESC) WHERE status <> 'open';
COMMENT ON TABLE public.my_bets IS
    'The owner''s real bets, one row per market, worked out by the worker (venues/kalshi/bets.py) from '
    'my_bet_fills and my_bet_settlements and replaced in place. profit NULL = open, or not explained by its '
    'trades (check_note says why). Never blended with paper. db/110.';

CREATE TABLE IF NOT EXISTS kalshi_account_state (
    id                BOOLEAN      PRIMARY KEY DEFAULT true CHECK (id),
    status            TEXT         NOT NULL DEFAULT 'not_connected'
                                   CHECK (status IN ('not_connected', 'connected', 'refused', 'failed')),
    detail            TEXT         CHECK (detail IS NULL OR length(detail) BETWEEN 1 AND 300),
    read_at           TIMESTAMPTZ,
    fills_from        TIMESTAMPTZ,
    settlements_from  TIMESTAMPTZ,
    backfilled_at     TIMESTAMPTZ,
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT kalshi_account_state_read CHECK (status <> 'connected' OR read_at IS NOT NULL)
);
COMMENT ON TABLE public.kalshi_account_state IS
    'One row: whether the view-only Kalshi key works, the last complete read, and where the next one starts. db/110.';
INSERT INTO kalshi_account_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ===================================================================== 2. guards
DO $$
DECLARE
    v_t text;
BEGIN
    FOREACH v_t IN ARRAY ARRAY['my_bet_fills', 'my_bet_settlements', 'my_bet_markets'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', v_t || '_immutable', v_t);
        EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I '
                       'FOR EACH ROW EXECUTE FUNCTION public.reject_mutation()', v_t || '_immutable', v_t);
    END LOOP;
    FOREACH v_t IN ARRAY ARRAY['my_bets', 'kalshi_account_state'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', v_t || '_no_delete', v_t);
        EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.%I '
                       'FOR EACH ROW EXECUTE FUNCTION public.reject_mutation()', v_t || '_no_delete', v_t);
    END LOOP;
    FOREACH v_t IN ARRAY ARRAY['my_bet_fills', 'my_bet_settlements', 'my_bet_markets', 'my_bets',
                               'kalshi_account_state'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', v_t || '_no_truncate', v_t);
        EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I '
                       'FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate()', v_t || '_no_truncate', v_t);
    END LOOP;
END;
$$;

-- ===================================================================== 3. the readers
-- One bet for the page. `ticket`: the newest "Get Kalshi link" for this combo
-- (db/104, db/106); a Bet $X ticket has no commitment, so only its kind.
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
        'legs', CASE WHEN m.combo THEN m.legs END,
        'miss', CASE WHEN m.combo THEN m.misses_allowed END,
        'ticket', (SELECT jsonb_build_object(
                       'id', l.commitment_id, 'tier', CASE WHEN l.commitment_id IS NULL THEN 'target' ELSE c.payload ->> 'tier' END,
                       'd', (coalesce(c.committed_at, l.created_at) AT TIME ZONE 'America/Chicago')::date)
                     FROM public.kalshi_combo_links l LEFT JOIN public.commitments c ON c.id = l.commitment_id
                    WHERE l.combo_market_ticker = b.ticker AND l.status = 'answered'
                    ORDER BY l.created_at DESC, l.id DESC LIMIT 1)))
      FROM (SELECT 1) one LEFT JOIN public.my_bet_markets m ON m.ticker = b.ticker;
$$;

CREATE OR REPLACE FUNCTION public.my_bets_totals(p_tests boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH d AS (
        SELECT (now() AT TIME ZONE 'America/Chicago') AS l
    ), p (k, since) AS (
        SELECT 'week', date_trunc('week', d.l) AT TIME ZONE 'America/Chicago' FROM d
        UNION ALL SELECT 'month', date_trunc('month', d.l) AT TIME ZONE 'America/Chicago' FROM d
        UNION ALL SELECT 'all', '-infinity'::timestamptz
    )
    SELECT jsonb_object_agg(t.k, t.j) FROM (
        SELECT p.k, jsonb_build_object(
                   'pl', round(coalesce(sum(b.profit), 0), 2), 'staked', round(coalesce(sum(b.staked), 0), 2),
                   'back', round(coalesce(sum(b.got_back), 0), 2), 'fees', round(coalesce(sum(b.fees), 0), 2),
                   'n', count(b.ticker), 'won', count(*) FILTER (WHERE b.profit > 0)) AS j
          FROM p LEFT JOIN public.my_bets b
            ON b.is_test = coalesce(p_tests, false) AND b.profit IS NOT NULL AND b.closed_at >= p.since
         GROUP BY p.k) t;
$$;

CREATE OR REPLACE FUNCTION public.my_bets_page(p_tests boolean DEFAULT false, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH mine AS (
        SELECT b.* FROM public.my_bets b WHERE b.is_test = coalesce(p_tests, false)
    ), done AS (
        SELECT b.ticker, (b.closed_at AT TIME ZONE 'America/Chicago')::date AS d
          FROM mine b WHERE b.status <> 'open'
         ORDER BY b.closed_at DESC, b.ticker LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
    ), shown_days AS (
        SELECT DISTINCT d FROM done
    ), days AS (
        -- A day's profit is the whole day's, even when the list stops inside it.
        SELECT s.d, (SELECT round(coalesce(sum(b.profit), 0), 2) FROM mine b
                      WHERE b.status <> 'open' AND (b.closed_at AT TIME ZONE 'America/Chicago')::date = s.d) AS pl,
               (SELECT jsonb_agg(public.my_bet_json(b) ORDER BY b.closed_at DESC, b.ticker)
                  FROM public.my_bets b JOIN done x ON x.ticker = b.ticker WHERE x.d = s.d) AS bets
          FROM shown_days s
    )
    SELECT jsonb_build_object(
        'as_of', now(),
        'state', (SELECT jsonb_strip_nulls(jsonb_build_object('s', s.status, 'why', s.detail, 'at', s.read_at))
                    FROM public.kalshi_account_state s),
        'totals', public.my_bets_totals(p_tests),
        'risk', (SELECT round(coalesce(sum(b.at_risk), 0), 2) FROM mine b WHERE b.status = 'open'),
        'open', (SELECT coalesce(jsonb_agg(public.my_bet_json(b) ORDER BY b.opened_at DESC NULLS LAST, b.ticker), '[]')
                   FROM public.my_bets b WHERE b.is_test = coalesce(p_tests, false) AND b.status = 'open'),
        'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('d', d.d, 'pl', d.pl, 'bets', d.bets) ORDER BY d.d DESC), '[]')
                   FROM days d),
        'checks', (SELECT count(*) FROM mine b WHERE b.check_note IS NOT NULL),
        'uncounted', (SELECT count(*) FROM mine b WHERE b.status <> 'open' AND b.profit IS NULL),
        'more', (SELECT count(*) FROM mine b WHERE b.status <> 'open') > (SELECT count(*) FROM done));
$$;

CREATE OR REPLACE FUNCTION public.my_bets_placed(p_ids bigint[])
RETURNS SETOF bigint
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT DISTINCT l.commitment_id
      FROM public.kalshi_combo_links l JOIN public.my_bets b ON b.ticker = l.combo_market_ticker
     WHERE l.commitment_id = ANY (p_ids) AND l.status = 'answered';
$$;

CREATE OR REPLACE FUNCTION public.ctx_my_bets()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'about', 'REAL money: the owner''s own Kalshi bets, placed by hand and read with a view-only key. Never add '
                 'these to the paper parlays or an agent''s record. pl = profit after fees, in dollars; n = bets '
                 'finished; week starts Monday, Chicago. st: open, sold (early), won, lost, settled. note = its '
                 'figures disagree with Kalshi''s.',
        'state', (SELECT jsonb_strip_nulls(jsonb_build_object('s', s.status, 'at', s.read_at))
                    FROM public.kalshi_account_state s),
        'totals', public.my_bets_totals(false),
        'open', (SELECT coalesce(jsonb_agg(x.j), '[]') FROM (
                    SELECT public.my_bet_json(b) - 'k' - 'px' AS j FROM public.my_bets b
                     WHERE NOT b.is_test AND b.status = 'open' ORDER BY b.opened_at DESC NULLS LAST LIMIT 15) x),
        'last_finished', (SELECT coalesce(jsonb_agg(x.j), '[]') FROM (
                    SELECT public.my_bet_json(b) - 'k' - 'px' - 'legs' AS j FROM public.my_bets b
                     WHERE NOT b.is_test AND b.status <> 'open' ORDER BY b.closed_at DESC LIMIT 10) x));
$$;

-- ===================================================================== 4. the e2e fixture
-- Five test bets around today. Returns how many. Rerunning refreshes their dates.
CREATE OR REPLACE FUNCTION public.add_test_my_bets(p_marker text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n int;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_owner() OR NOT public.e2e_marker_ok(p_marker) THEN
        RAISE EXCEPTION 'add_test_my_bets: the owner with the verified test marker only';
    END IF;
    INSERT INTO public.my_bet_markets (ticker, title, yes_label, no_label, combo, legs, misses_allowed, is_test)
    VALUES ('E2E-COMBO', 'Test combo', NULL, NULL, true,
            '[{"m":"E2E-L1","e":"E2E-G1","s":"yes","t":"Test Lakers win","g":"Test Lakers at Test Suns"},{"m":"E2E-L2","e":"E2E-G2","s":"no","t":"Test Chiefs win","g":"Test Chiefs at Test Bills"},{"m":"E2E-L3","e":"E2E-G3","s":"yes","t":"Test Player 25+ points"}]',
            0, true),
           ('E2E-COMBO-UNKNOWN', 'Test combo, rule unknown', NULL, NULL, true,
            '[{"m":"E2E-L1","e":"E2E-G1","s":"yes","t":"Test Lakers win","g":"Test Lakers at Test Suns"}]', NULL, true),
           ('E2E-SOLD', 'Test Chiefs at Test Bills', 'Test Chiefs win', 'Test Chiefs win', false, '[]', NULL, true),
           ('E2E-WON', 'Test Lakers at Test Suns', 'Test Lakers win', 'Test Lakers win', false, '[]', NULL, true)
    ON CONFLICT (ticker) DO NOTHING;
    INSERT INTO public.my_bets AS b (ticker, side, status, contracts, avg_price, staked, fees, got_back, realised, profit,
                                     at_risk, to_win, opened_at, closed_at, check_note, is_test)
    VALUES ('E2E-COMBO', 'yes', 'open', 84.5, 0.115, 10.00, 0.28, 0, 0, NULL, 10.00, 84.50, now() - interval '1 hour', NULL, NULL, true),
           ('E2E-COMBO-UNKNOWN', 'yes', 'lost', 20, 0.10, 2.10, 0.10, 0, -2.10, -2.10, 0, 0, now() - interval '3 days', now(), NULL, true),
           ('E2E-SOLD', 'yes', 'sold', 30, 0.48, 15.00, 0.60, 12.00, -3.00, -3.00, 0, 0, now() - interval '2 days', now(), NULL, true),
           ('E2E-WON', 'yes', 'won', 31.2, 0.31, 10.00, 0.33, 31.20, 21.20, 21.20, 0, 0, now() - interval '2 days', now(), NULL, true),
           ('E2E-UNEXPLAINED', 'yes', 'won', 6, 0.40, 2.40, 0, 10.00, 0, NULL, 0, 0, now() - interval '2 days', now(),
            'Kalshi settled 10 contracts; our trades show 6', true)
    ON CONFLICT (ticker) DO UPDATE SET opened_at = EXCLUDED.opened_at, closed_at = EXCLUDED.closed_at, updated_at = now();
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
END;
$$;

-- ===================================================================== 5. access
ALTER TABLE my_bet_fills         ENABLE ROW LEVEL SECURITY;
ALTER TABLE my_bet_settlements   ENABLE ROW LEVEL SECURITY;
ALTER TABLE my_bet_markets       ENABLE ROW LEVEL SECURITY;
ALTER TABLE my_bets              ENABLE ROW LEVEL SECURITY;
ALTER TABLE kalshi_account_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON my_bet_fills, my_bet_settlements, my_bet_markets, my_bets, kalshi_account_state
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE my_bet_fills_id_seq, my_bet_settlements_id_seq, my_bet_markets_id_seq, my_bets_id_seq
    FROM PUBLIC, anon, authenticated;
GRANT SELECT ON my_bet_fills, my_bet_settlements, my_bet_markets, my_bets, kalshi_account_state
    TO authenticated, valemont_readonly;

DO $$
DECLARE
    v_t text;
BEGIN
    FOREACH v_t IN ARRAY ARRAY['my_bet_fills', 'my_bet_settlements', 'my_bet_markets', 'my_bets',
                               'kalshi_account_state'] LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_t || '_owner_read', v_t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_owner()))',
                       v_t || '_owner_read', v_t);
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.my_bet_json(public.my_bets)       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_bets_totals(boolean)           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_bets_page(boolean, integer)    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_bets_placed(bigint[])          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.ctx_my_bets()                     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_test_my_bets(text)            FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_bet_json(public.my_bets), public.my_bets_totals(boolean),
    public.my_bets_page(boolean, integer), public.my_bets_placed(bigint[]), public.ctx_my_bets()
    TO authenticated, valemont_readonly;
GRANT EXECUTE ON FUNCTION public.add_test_my_bets(text) TO authenticated;

INSERT INTO context_providers (key, label, fn, brief_section, sort)
VALUES ('my_bets', 'My Bets', 'public.ctx_my_bets()'::regprocedure, false, 54)
ON CONFLICT (key) DO NOTHING;

INSERT INTO migration_log (name) VALUES ('110_my_bets')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== 6. self-test
-- Run on paste, rolled back ('selftest-rollback').
DO $$
DECLARE
    v_wk  timestamptz := date_trunc('week', now() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago';
    v_mo  timestamptz := date_trunc('month', now() AT TIME ZONE 'America/Chicago') AT TIME ZONE 'America/Chicago';
    v_n   int := 0;
    v_t   text;
    v_f0  jsonb;
    v_p   jsonb;
    v_x   jsonb;
BEGIN
    BEGIN
        v_f0 := public.my_bets_page(false);
        INSERT INTO public.my_bet_fills (fill_id, ticker, side, count, yes_price, no_price, fee, filled_at, is_test)
        VALUES ('selftest-1', 'E2E-ST', 'yes', 10, 0.4, 0.6, 0.17, now(), true);
        INSERT INTO public.my_bet_settlements (ticker, result, yes_count, no_count, revenue, settled_at, is_test)
        VALUES ('E2E-ST', 'yes', 10, 0, 10, now(), true);
        INSERT INTO public.my_bet_markets (ticker, title, yes_label, no_label, is_test)
        VALUES ('E2E-ST', 'Title', 'Yes words', 'No words', true);
        INSERT INTO public.my_bets (ticker, status, contracts, staked, fees, got_back, realised, at_risk, to_win, is_test)
        VALUES ('E2E-DEL', 'open', 0, 0, 0, 0, 0, 0, 0, true);

        -- ------------------------------------------------ 1. append-only, no truncate, no delete
        FOREACH v_t IN ARRAY ARRAY[
            'UPDATE public.my_bet_fills SET fee = 0', 'DELETE FROM public.my_bet_fills', 'TRUNCATE public.my_bet_fills',
            'UPDATE public.my_bet_settlements SET revenue = 0', 'DELETE FROM public.my_bet_settlements',
            'TRUNCATE public.my_bet_settlements', 'UPDATE public.my_bet_markets SET title = title',
            'DELETE FROM public.my_bet_markets', 'TRUNCATE public.my_bet_markets',
            'DELETE FROM public.kalshi_account_state', 'TRUNCATE public.kalshi_account_state', 'TRUNCATE public.my_bets',
            'DELETE FROM public.my_bets WHERE ticker = ''E2E-DEL'''] LOOP
            BEGIN
                EXECUTE v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: accepted: %', v_t;
            EXCEPTION WHEN raise_exception THEN
                IF SQLERRM LIKE 'SELFTEST FAILED%' THEN RAISE; END IF;
            END;
        END LOOP;

        -- ------------------------------------------------ 2. the shapes a row may not have
        FOREACH v_t IN ARRAY ARRAY[
            -- my_bets: test flag, over/open, unexplained, sums, mode
            $q$('E2E-X','yes','open',1,.5,.5,0,0,0,NULL,.5,1,now(),NULL,NULL,false,'live')$q$,
            $q$('E2E-X','yes','open',1,.5,.5,0,0,0,NULL,.5,1,now(),now(),NULL,true,'live')$q$,
            $q$('E2E-X','yes','won',1,.5,.5,0,1,.5,.5,0,0,now(),NULL,NULL,true,'live')$q$,
            $q$('E2E-X','yes','open',1,.5,.5,0,.5,0,0,.5,1,now(),NULL,NULL,true,'live')$q$,
            $q$('E2E-X','yes','won',1,.5,.5,0,1,0,NULL,0,0,now(),now(),NULL,true,'live')$q$,
            $q$('E2E-X','yes','won',1,.5,.5,0,1,.6,.6,0,0,now(),now(),NULL,true,'live')$q$,
            $q$('E2E-X','yes','won',1,.5,.5,0,1,.5,.5,0,0,now(),now(),NULL,true,'paper')$q$] LOOP
            BEGIN
                EXECUTE 'INSERT INTO public.my_bets (ticker, side, status, contracts, avg_price, staked, fees, got_back, '
                        'realised, profit, at_risk, to_win, opened_at, closed_at, check_note, is_test, mode) VALUES ' || v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: my_bets accepted %', v_t;
            EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
            END;
        END LOOP;
        BEGIN
            INSERT INTO public.my_bet_fills (fill_id, ticker, side, count, yes_price, no_price, fee, filled_at, is_test)
            VALUES ('selftest-1', 'E2E-ST', 'yes', 10, 0.4, 0.6, 0.17, now(), true);
            RAISE EXCEPTION 'SELFTEST FAILED: the same trade twice';
        EXCEPTION WHEN unique_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            INSERT INTO public.my_bet_markets (ticker, combo, misses_allowed, is_test) VALUES ('E2E-X', false, 0, true);
            RAISE EXCEPTION 'SELFTEST FAILED: a miss rule on a single market';
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            UPDATE public.kalshi_account_state SET status = 'connected', read_at = NULL;
            RAISE EXCEPTION 'SELFTEST FAILED: connected without a read';
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        IF v_n <> 10 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 10 shapes refused', v_n; END IF;

        -- ------------------------------------------------ 3. the totals and their edges
        UPDATE public.my_bets SET closed_at = '2001-01-01' WHERE is_test AND status <> 'open';  -- earlier e2e rows
        v_x := public.my_bets_totals(true);
        IF (v_x #>> '{all,won}')::int > (v_x #>> '{all,n}')::int THEN
            RAISE EXCEPTION 'SELFTEST FAILED: more won than finished %', v_x;
        END IF;
        INSERT INTO public.my_bets (ticker, side, status, contracts, avg_price, staked, fees, got_back, realised, profit,
                                    at_risk, to_win, opened_at, closed_at, check_note, is_test)
        VALUES ('E2E-ST',   'yes', 'won',  10, .4, 4.17, .17, 10, 5.83, 5.83, 0, 0, v_wk, v_wk, NULL, true),
               ('E2E-ST-W', 'no',  'lost', 10, .4, 4, 0, 0, -4, -4, 0, 0, v_wk, v_wk - interval '1 microsecond', NULL, true),
               ('E2E-ST-M', 'yes', 'sold', 10, .4, 100, 0, 170, 70, 70, 0, 0, v_mo, v_mo, NULL, true),
               ('E2E-ST-N', 'yes', 'sold', 10, .4, 100, 0, 1100, 1000, 1000, 0, 0, v_mo, v_mo - interval '1 microsecond', NULL, true),
               ('E2E-ST-U', 'yes', 'won',  10, .4, 4, 0, 9999, 0, NULL, 0, 0, now(), now(), 'unexplained', true),
               ('E2E-ST-O', 'yes', 'open', 6, .4, 4.3, .3, 2.4, .62, NULL, 2.52, 6, now(), NULL, NULL, true);
        v_p := public.my_bets_page(true, 500);
        IF (v_p #>> '{totals,all,pl}')::numeric - (v_x #>> '{all,pl}')::numeric <> 1071.83
           OR (v_p #>> '{totals,all,n}')::int - (v_x #>> '{all,n}')::int <> 4
           OR (v_p #>> '{totals,all,won}')::int - (v_x #>> '{all,won}')::int <> 3
           OR (v_p #>> '{totals,all,fees}')::numeric - (v_x #>> '{all,fees}')::numeric <> 0.17
           OR (v_p #>> '{totals,all,staked}')::numeric - (v_x #>> '{all,staked}')::numeric <> 208.17
           OR (v_p #>> '{totals,all,back}')::numeric - (v_x #>> '{all,back}')::numeric <> 1280 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: all time %', v_p #> '{totals,all}';
        END IF;
        IF (v_p #>> '{totals,week,pl}')::numeric
           <> 5.83 + (CASE WHEN v_mo >= v_wk THEN 70 ELSE 0 END) + (CASE WHEN v_mo > v_wk THEN 1000 ELSE 0 END) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: week %', v_p #> '{totals,week}';
        END IF;
        IF (v_p #>> '{totals,month,pl}')::numeric
           <> 70 + (CASE WHEN v_wk >= v_mo THEN 5.83 ELSE 0 END) + (CASE WHEN v_wk > v_mo THEN -4 ELSE 0 END) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: month %', v_p #> '{totals,month}';
        END IF;

        -- ------------------------------------------------ 4. the page: one bet's words, an uncounted bet, the list's end
        SELECT b.j INTO v_x FROM jsonb_array_elements(v_p -> 'days') d (j), jsonb_array_elements(d.j -> 'bets') b (j)
         WHERE b.j ->> 'k' = 'E2E-ST';
        IF v_x ->> 't' <> 'Title' OR v_x ->> 'l' <> 'Yes words' OR (v_x ->> 'pl')::numeric <> 5.83
           OR v_x ? 'risk' OR v_x ? 'combo' OR v_x ? 'ticket' OR v_x ? 'note' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a finished bet reads %', v_x;
        END IF;
        SELECT o.j INTO v_x FROM jsonb_array_elements(v_p -> 'open') o (j) WHERE o.j ->> 'k' = 'E2E-ST-O';
        IF (v_x ->> 'risk')::numeric <> 2.52 OR (v_x ->> 'win')::numeric <> 6 OR (v_x ->> 'made')::numeric <> 0.62
           OR v_x ? 'pl' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an open bet reads %', v_x;
        END IF;
        IF (v_p ->> 'uncounted')::int < 1 OR (v_p ->> 'checks')::int < 1 OR (v_p ->> 'more')::boolean THEN
            RAISE EXCEPTION 'SELFTEST FAILED: checks % uncounted % more %', v_p -> 'checks', v_p -> 'uncounted', v_p -> 'more';
        END IF;
        v_x := public.my_bets_page(true, 1);
        IF NOT (v_x ->> 'more')::boolean OR jsonb_array_length(v_x #> '{days,0,bets}') <> 1
           OR jsonb_array_length(v_x -> 'days') <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a list of one: %', v_x -> 'days';
        END IF;

        -- ------------------------------------------------ 5. real and test never meet; Wags sees real only
        IF public.my_bets_page(false) IS DISTINCT FROM v_f0 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: test rows changed the real page';
        END IF;
        IF public.ctx_my_bets()::text LIKE '%Title%' OR public.ctx_my_bets() -> 'totals' <> v_f0 -> 'totals' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: Wags sees test rows';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN RAISE; END IF;
    END;
    RAISE NOTICE '110 self-test passed (rolled back)';
END;
$$;
