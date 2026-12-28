-- db/112_my_bets_live.sql
--
-- My Bets while games are on (owner-approved mock, 2026-12-28:
-- apps/web/design-mocks/live-mock.html). REAL money, read only, as db/110-111.
--
--   my_bet_now       one row per bet the worker has priced: its chance, what that
--     is worth, what Kalshi's posted price would pay after the fee (NULL: no
--     price posted), and each leg's own chance. Replaced every minute.
--   my_bet_line      the same through the night, a row when it moves. Kept 90 days.
--   my_bet_moments   the legs that moved the owner's money. A leg comes in or
--     goes out once. Never changed.
--   my_bets_live(tests)          the open bets as last priced, and the night so far.
--   my_bet_worth(ticker, tests)  one bet's line.
--
-- The worker writes all three (venues/kalshi/live_job.py) from Kalshi's public
-- prices: never the account key, never an order. worth is our figure (the legs'
-- live prices and how they move together); pays is Kalshi's.
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

-- ===================================================================== 1. the tables
CREATE TABLE IF NOT EXISTS my_bet_now (
    ticker     TEXT         PRIMARY KEY CHECK (length(ticker) BETWEEN 1 AND 200),
    chance     NUMERIC      CHECK (chance BETWEEN 0 AND 1),
    worth      NUMERIC      CHECK (worth >= 0),
    pays       NUMERIC      CHECK (pays >= 0),
    legs       JSONB        NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(legs) = 'object'),
    priced_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    is_test    BOOLEAN      NOT NULL DEFAULT false,
    CONSTRAINT my_bet_now_test CHECK (is_test = (ticker LIKE 'E2E-%')),
    CONSTRAINT my_bet_now_both CHECK ((chance IS NULL) = (worth IS NULL))
) WITH (fillfactor = 70);
COMMENT ON TABLE public.my_bet_now IS
    'The owner''s open bets as last priced from Kalshi''s public prices. chance and worth are ours; pays is Kalshi''s '
    'posted price for the whole bet after its fee, NULL when none. legs: {"market:side": chance}. db/112.';

CREATE TABLE IF NOT EXISTS my_bet_line (
    id       BIGSERIAL    PRIMARY KEY,
    ticker   TEXT         NOT NULL CHECK (length(ticker) BETWEEN 1 AND 200),
    at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    chance   NUMERIC      NOT NULL CHECK (chance BETWEEN 0 AND 1),
    worth    NUMERIC      NOT NULL CHECK (worth >= 0),
    pays     NUMERIC      CHECK (pays >= 0),
    is_test  BOOLEAN      NOT NULL DEFAULT false,
    CONSTRAINT my_bet_line_test CHECK (is_test = (ticker LIKE 'E2E-%'))
);
CREATE INDEX IF NOT EXISTS my_bet_line_bet ON my_bet_line (ticker, at);
COMMENT ON TABLE public.my_bet_line IS 'What each open bet was worth, a row when it moved. The worker drops rows past 90 days. db/112.';

CREATE TABLE IF NOT EXISTS my_bet_moments (
    id       BIGSERIAL    PRIMARY KEY,
    at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    leg      TEXT         NOT NULL CHECK (length(leg) BETWEEN 1 AND 200),
    side     TEXT         NOT NULL CHECK (side IN ('yes', 'no')),
    kind     TEXT         NOT NULL CHECK (kind IN ('in', 'out', 'up', 'down')),
    was      NUMERIC      NOT NULL CHECK (was BETWEEN 0 AND 1),
    chance   NUMERIC      NOT NULL CHECK (chance BETWEEN 0 AND 1),
    moved    NUMERIC      NOT NULL,
    is_test  BOOLEAN      NOT NULL DEFAULT false,
    CONSTRAINT my_bet_moments_test CHECK (is_test = (leg LIKE 'E2E-%')),
    CONSTRAINT my_bet_moments_way CHECK (CASE kind WHEN 'in' THEN chance = 1 WHEN 'out' THEN chance = 0
                                                   WHEN 'up' THEN chance > was ELSE chance < was END)
);
CREATE UNIQUE INDEX IF NOT EXISTS my_bet_moments_once ON my_bet_moments (leg, side) WHERE kind IN ('in', 'out');
CREATE INDEX IF NOT EXISTS my_bet_moments_at ON my_bet_moments (at);
COMMENT ON TABLE public.my_bet_moments IS
    'A leg that moved the owner''s open bets: in, out, up or down, its chance before and after, and by how much money. db/112.';

DROP TRIGGER IF EXISTS my_bet_line_immutable ON my_bet_line;
CREATE TRIGGER my_bet_line_immutable BEFORE UPDATE ON my_bet_line FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS my_bet_moments_immutable ON my_bet_moments;
CREATE TRIGGER my_bet_moments_immutable BEFORE UPDATE OR DELETE ON my_bet_moments
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();

DO $$
DECLARE
    v_t text;
BEGIN
    FOREACH v_t IN ARRAY ARRAY['my_bet_now', 'my_bet_line', 'my_bet_moments'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', v_t || '_no_truncate', v_t);
        EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate()',
                       v_t || '_no_truncate', v_t);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_t);
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', v_t);
        EXECUTE format('GRANT SELECT ON public.%I TO authenticated, valemont_readonly', v_t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_t || '_owner_read', v_t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT public.is_owner()))',
                       v_t || '_owner_read', v_t);
    END LOOP;
END;
$$;
REVOKE ALL ON SEQUENCE my_bet_line_id_seq, my_bet_moments_id_seq FROM PUBLIC, anon, authenticated;

-- ===================================================================== 2. the readers
-- bets: {ticker: {c chance, w worth, x pays, at, l {"market:side": chance}}}, open
-- bets only. night: newest first, since 6 AM Chicago (a late game is still last night's).
CREATE OR REPLACE FUNCTION public.my_bets_live(p_tests boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT jsonb_build_object(
        'as_of', now(),
        'bets', (SELECT coalesce(jsonb_object_agg(n.ticker, jsonb_strip_nulls(jsonb_build_object(
                            'c', round(n.chance, 5), 'w', round(n.worth, 2), 'x', round(n.pays, 2),
                            'at', extract(epoch FROM n.priced_at)::bigint, 'l', n.legs))), '{}')
                   FROM public.my_bet_now n JOIN public.my_bets b ON b.ticker = n.ticker
                  WHERE b.status = 'open' AND b.is_test = coalesce(p_tests, false)),
        'night', (SELECT coalesce(jsonb_agg(x.j ORDER BY x.id DESC), '[]') FROM (
                      SELECT m.id, jsonb_strip_nulls(jsonb_build_object(
                                 'id', m.id, 'at', extract(epoch FROM m.at)::bigint, 'm', m.leg, 's', m.side, 'k', m.kind,
                                 'was', round(m.was, 3), 'p', round(m.chance, 3), 'd', round(m.moved, 2), 't', f.title)) AS j
                        FROM public.my_bet_moments m LEFT JOIN public.my_bet_legs f ON f.ticker = m.leg
                       WHERE m.is_test = coalesce(p_tests, false)
                         AND m.at >= (((now() AT TIME ZONE 'America/Chicago') - interval '6 hours')::date + time '06:00')
                                     AT TIME ZONE 'America/Chicago'
                       ORDER BY m.id DESC LIMIT 20) x));
$$;

-- One bet's line, [[epoch seconds, worth], ...], oldest first.
CREATE OR REPLACE FUNCTION public.my_bet_worth(p_ticker text, p_tests boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_array(extract(epoch FROM x.at)::bigint, round(x.worth, 2)) ORDER BY x.at, x.id), '[]')
      FROM (SELECT l.at, l.id, l.worth FROM public.my_bet_line l
             WHERE l.ticker = p_ticker AND l.is_test = coalesce(p_tests, false)
             ORDER BY l.at DESC, l.id DESC LIMIT 2000) x;
$$;

-- The e2e fixture: db/111's bets, and one more open one, priced, with a night behind it.
CREATE OR REPLACE FUNCTION public.add_test_my_bets_live(p_marker text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_n int;
BEGIN
    v_n := public.add_test_my_bet_legs(p_marker);      -- refuses anyone but the owner with the marker
    INSERT INTO public.my_bet_legs (ticker, event_ticker, title, game, result, settled_at, is_test)
    VALUES ('E2E-V1', 'E2E-G1', 'Test Suns wins', 'Test Lakers at Test Suns', 'yes', now(), true),
           ('E2E-V2', 'E2E-G3', 'Test Guard: 25+ points', '', NULL, NULL, true),
           ('E2E-V3', 'E2E-G2', 'Test Bills wins', 'Test Chiefs at Test Bills', NULL, NULL, true)
    ON CONFLICT (ticker) DO NOTHING;
    INSERT INTO public.my_bet_markets (ticker, title, combo, legs, misses_allowed, is_test)
    VALUES ('E2E-LIVE', 'Test combo, priced', true,
            '[{"m":"E2E-V1","e":"E2E-G1","s":"yes"},{"m":"E2E-V2","e":"E2E-G3","s":"yes"},{"m":"E2E-V3","e":"E2E-G2","s":"yes"}]', 0, true)
    ON CONFLICT (ticker) DO NOTHING;
    INSERT INTO public.my_bets AS b (ticker, side, status, contracts, avg_price, staked, fees, got_back, realised, at_risk, to_win, opened_at, is_test)
    VALUES ('E2E-LIVE', 'yes', 'open', 84.5, 0.115, 10.00, 0.28, 0, 0, 10.00, 84.50, now() - interval '1 hour', true)
    ON CONFLICT (ticker) DO UPDATE SET opened_at = EXCLUDED.opened_at, updated_at = now();
    INSERT INTO public.my_bet_now (ticker, chance, worth, pays, legs, is_test)
    VALUES ('E2E-LIVE', 0.28, 23.66, 21.10, '{"E2E-V1:yes": 1, "E2E-V2:yes": 0.51, "E2E-V3:yes": 0.55}', true)
    ON CONFLICT (ticker) DO UPDATE SET priced_at = now();
    IF NOT EXISTS (SELECT 1 FROM public.my_bet_line WHERE ticker = 'E2E-LIVE' AND at > now() - interval '20 hours') THEN
        INSERT INTO public.my_bet_line (ticker, at, chance, worth, is_test)
        SELECT 'E2E-LIVE', now() - v.ago, v.c, v.w, true
          FROM (VALUES (interval '50 minutes', 0.12, 10.14), (interval '30 minutes', 0.2, 16.9), (interval '9 minutes', 0.15, 12.68),
                       (interval '1 minute', 0.28, 23.66)) v (ago, c, w);
        INSERT INTO public.my_bet_moments (leg, side, kind, was, chance, moved, is_test)
        VALUES ('E2E-V2', 'yes', 'up', 0.31, 0.51, 9.28, true);
    END IF;
    RETURN v_n;
END;
$$;

-- ===================================================================== 3. access
REVOKE ALL ON FUNCTION public.my_bets_live(boolean)          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_bet_worth(text, boolean)    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_test_my_bets_live(text)    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_bets_live(boolean), public.my_bet_worth(text, boolean) TO authenticated, valemont_readonly;
GRANT EXECUTE ON FUNCTION public.add_test_my_bets_live(text) TO authenticated;

INSERT INTO migration_log (name) VALUES ('112_my_bets_live')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== 4. self-test
-- Run on paste, rolled back ('selftest-rollback').
DO $$
DECLARE
    v_six timestamptz := (((now() AT TIME ZONE 'America/Chicago') - interval '6 hours')::date + time '06:00') AT TIME ZONE 'America/Chicago';
    v_r0  jsonb;
    v_p   jsonb;
    v_t   text;
BEGIN
    BEGIN
        v_r0 := public.my_bets_live(false) - 'as_of';
        INSERT INTO public.my_bets (ticker, side, status, contracts, avg_price, staked, fees, got_back, realised, profit,
                                    at_risk, to_win, opened_at, closed_at, is_test) VALUES
            ('E2E-LV1', 'yes', 'open', 10, .1, 1, 0, 0, 0, NULL, 1, 10, now(), NULL, true),
            ('E2E-LV2', 'yes', 'open', 10, .1, 1, 0, 0, 0, NULL, 1, 10, now(), NULL, true),
            ('E2E-LV3', 'yes', 'lost', 10, .1, 1, 0, 0, -1, -1, 0, 0, now(), now(), true);
        INSERT INTO public.my_bet_legs (ticker, title, is_test) VALUES ('E2E-LVA', 'P One: 6+ assists', true);
        INSERT INTO public.my_bet_now (ticker, chance, worth, pays, legs, priced_at, is_test) VALUES
            ('E2E-LV1', 0.123456, 1.23456, 1.005, '{"E2E-LVA:yes": 0.5}', '2026-12-28 20:00+00', true),
            ('E2E-LV2', NULL, NULL, NULL, '{}', now(), true),
            ('E2E-LV3', 0.5, 5, NULL, '{}', now(), true);
        INSERT INTO public.my_bet_line (ticker, at, chance, worth, is_test) VALUES
            ('E2E-LV1', '2026-12-28 20:00+00', .1, 1.004, true), ('E2E-LV1', '2026-12-28 19:00+00', .2, 2, true),
            ('E2E-LV2', '2026-12-28 19:30+00', .3, 3, true);
        INSERT INTO public.my_bet_moments (leg, side, kind, was, chance, moved, at, is_test) VALUES
            ('E2E-LVA', 'yes', 'up', .4, .5, .257, v_six - interval '1 second', true),
            ('E2E-LVA', 'yes', 'up', .4, .5, .257, v_six, true),
            ('E2E-LVA', 'yes', 'down', .5, .4444, -.3, now(), true),
            ('E2E-LVA', 'yes', 'in', .4, 1, 2, now(), true),
            ('E2E-LVB', 'no', 'out', .4, 0, -2, now(), true);

        -- ------------------------------------------------ 1. the rules
        FOREACH v_t IN ARRAY ARRAY[
            'UPDATE public.my_bet_line SET worth = 1', 'UPDATE public.my_bet_moments SET moved = 1',
            'DELETE FROM public.my_bet_moments', 'TRUNCATE public.my_bet_line', 'TRUNCATE public.my_bet_moments',
            'TRUNCATE public.my_bet_now'] LOOP
            BEGIN
                EXECUTE v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: accepted: %', v_t;
            EXCEPTION WHEN raise_exception THEN
                IF SQLERRM LIKE 'SELFTEST FAILED%' THEN RAISE; END IF;
            END;
        END LOOP;
        FOREACH v_t IN ARRAY ARRAY[
            'my_bet_now (ticker, chance, worth, is_test) VALUES (''E2E-Q'', 1.1, 1, true)',
            'my_bet_now (ticker, chance, worth, is_test) VALUES (''E2E-Q'', 0.1, -1, true)',
            'my_bet_now (ticker, chance, is_test) VALUES (''E2E-Q'', 0.1, true)',
            'my_bet_now (ticker, legs, is_test) VALUES (''E2E-Q'', ''[]'', true)',
            'my_bet_now (ticker, pays, is_test) VALUES (''E2E-Q'', -1, true)',
            'my_bet_now (ticker) VALUES (''E2E-Q'')',
            'my_bet_line (ticker, chance, worth) VALUES (''E2E-Q'', 0.1, 1)',
            'my_bet_moments (leg, side, kind, was, chance, moved) VALUES (''E2E-Q'', ''yes'', ''up'', 0.1, 0.2, 1)',
            'my_bet_moments (leg, side, kind, was, chance, moved, is_test) VALUES (''E2E-Q'', ''yes'', ''up'', 0.3, 0.2, 1, true)',
            'my_bet_moments (leg, side, kind, was, chance, moved, is_test) VALUES (''E2E-Q'', ''yes'', ''down'', 0.1, 0.2, 1, true)',
            'my_bet_moments (leg, side, kind, was, chance, moved, is_test) VALUES (''E2E-Q'', ''yes'', ''in'', 0.1, 0.9, 1, true)',
            'my_bet_moments (leg, side, kind, was, chance, moved, is_test) VALUES (''E2E-Q'', ''yes'', ''out'', 0.1, 0.1, 1, true)'] LOOP
            BEGIN
                EXECUTE 'INSERT INTO public.' || v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: accepted %', v_t;
            EXCEPTION WHEN check_violation THEN NULL;
            END;
        END LOOP;
        BEGIN
            INSERT INTO public.my_bet_moments (leg, side, kind, was, chance, moved, is_test) VALUES ('E2E-LVA', 'yes', 'out', .4, 0, 2, true);
            RAISE EXCEPTION 'SELFTEST FAILED: a leg came in and went out';
        EXCEPTION WHEN unique_violation THEN NULL;
        END;

        -- ------------------------------------------------ 2. the night
        v_p := public.my_bets_live(true);
        IF v_p #> '{bets,E2E-LV1}' IS DISTINCT FROM
               '{"c": 0.12346, "w": 1.23, "x": 1.01, "at": 1798488000, "l": {"E2E-LVA:yes": 0.5}}'::jsonb
           OR (v_p #> '{bets,E2E-LV2}') ? 'w' OR NOT (v_p -> 'bets') ? 'E2E-LV2' OR (v_p -> 'bets') ? 'E2E-LV3' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the bets read %', v_p -> 'bets';
        END IF;
        SELECT jsonb_agg(x - 'id' - 'at' ORDER BY i) INTO v_p FROM jsonb_array_elements(v_p -> 'night') WITH ORDINALITY e (x, i)
         WHERE x ->> 'm' LIKE 'E2E-LV%';
        IF v_p IS DISTINCT FROM '[{"m": "E2E-LVB", "s": "no", "k": "out", "was": 0.400, "p": 0.000, "d": -2.00},
               {"m": "E2E-LVA", "s": "yes", "k": "in", "was": 0.400, "p": 1.000, "d": 2.00, "t": "P One: 6+ assists"},
               {"m": "E2E-LVA", "s": "yes", "k": "down", "was": 0.500, "p": 0.444, "d": -0.30, "t": "P One: 6+ assists"},
               {"m": "E2E-LVA", "s": "yes", "k": "up", "was": 0.400, "p": 0.500, "d": 0.26, "t": "P One: 6+ assists"}]'::jsonb THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the night reads %', v_p;
        END IF;
        IF public.my_bet_worth('E2E-LV1', true) IS DISTINCT FROM '[[1798484400, 2.00], [1798488000, 1.00]]'::jsonb
           OR public.my_bet_worth('E2E-LV1', false) <> '[]'::jsonb THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the line reads %', public.my_bet_worth('E2E-LV1', true);
        END IF;
        -- ------------------------------------------------ 3. real and test never meet
        IF (public.my_bets_live(false) - 'as_of') IS DISTINCT FROM v_r0 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: test rows changed the real night';
        END IF;
        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN RAISE; END IF;
    END;
    RAISE NOTICE '112 self-test passed (rolled back)';
END;
$$;
