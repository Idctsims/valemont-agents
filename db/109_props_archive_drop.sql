-- db/109_props_archive_drop.sql
--
-- Weeks 1-5 of the NFL props archive leave Postgres (owner, 2026-11-20: "to
-- Storage, and the tables are dropped"; docs/props_archive_storage.md section 11).
-- workers/scripts/props_archive_pg_export.py exported the four db/011 and
-- db/014 tables on 2026-12-28, read only, whole and column for column, to
-- nfl-props-archive/2026/postgres-weeks-01-05/. Each file's row count and md5
-- were rebuilt from the file and equal the database's
-- (docs/props_archive/postgres_weeks_01_05.json):
--
--   kalshi_markets        13710 rows  md5 642abc5c3c0199490b2acf0c2edc498e
--   kalshi_settlements    13710 rows  md5 b23381e1fdd9a7b382bd07c3d58a768f
--   kalshi_candles       110963 rows  md5 8114fd642533542ccb8ddf14de4d33ca
--   kalshi_trades         64306 rows  md5 5b0d42841e724748da0594fa20a30260
--
-- This file recomputes the same count and md5 and REFUSES, dropping nothing, if
-- any differs. Then it drops the four tables (their triggers and policies go
-- with them) and the two pregame trigger functions. No guard is disabled or
-- weakened: reject_mutation() and reject_truncate() stay, for every other
-- append-only table. No CASCADE: an unknown dependency refuses the drop.
--
-- Paste-by-hand, one transaction (the SQL Editor's), no BEGIN/COMMIT.

-- ===================================================================== 1 self-test (rolled back)
DO $$
DECLARE
    v_rows bigint;
    v_md5  text;
    v_n    integer;
BEGIN
    BEGIN
    PERFORM set_config('TimeZone', 'UTC', true);
    PERFORM set_config('DateStyle', 'ISO, MDY', true);
    PERFORM set_config('extra_float_digits', '1', true);
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.ticker::text, '\N'), coalesce(t.event_ticker::text, '\N'), coalesce(t.series_ticker::text, '\N'), coalesce(t.sport::text, '\N'), coalesce(t.game_id::text, '\N'), coalesce(t.kickoff::text, '\N'), coalesce(t.kickoff_source::text, '\N'), coalesce(t.floor_strike::text, '\N'), coalesce(t.title::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_markets t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 13710 OR v_md5 IS DISTINCT FROM '642abc5c3c0199490b2acf0c2edc498e' THEN
        RAISE EXCEPTION 'SELFTEST FAILED: kalshi_markets differs from the export manifest (% rows, expected 13710); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.market_id::text, '\N'), coalesce(t.result::text, '\N'), coalesce(t.settlement_value::text, '\N'), coalesce(t.settlement_ts::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_settlements t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 13710 OR v_md5 IS DISTINCT FROM 'b23381e1fdd9a7b382bd07c3d58a768f' THEN
        RAISE EXCEPTION 'SELFTEST FAILED: kalshi_settlements differs from the export manifest (% rows, expected 13710); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.market_id::text, '\N'), coalesce(t.period_minutes::text, '\N'), coalesce(t.end_period_ts::text, '\N'), coalesce(t.yes_bid_open::text, '\N'), coalesce(t.yes_bid_high::text, '\N'), coalesce(t.yes_bid_low::text, '\N'), coalesce(t.yes_bid_close::text, '\N'), coalesce(t.yes_ask_open::text, '\N'), coalesce(t.yes_ask_high::text, '\N'), coalesce(t.yes_ask_low::text, '\N'), coalesce(t.yes_ask_close::text, '\N'), coalesce(t.trade_open::text, '\N'), coalesce(t.trade_high::text, '\N'), coalesce(t.trade_low::text, '\N'), coalesce(t.trade_close::text, '\N'), coalesce(t.volume::text, '\N'), coalesce(t.open_interest::text, '\N'), coalesce(t.source::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_candles t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 110963 OR v_md5 IS DISTINCT FROM '8114fd642533542ccb8ddf14de4d33ca' THEN
        RAISE EXCEPTION 'SELFTEST FAILED: kalshi_candles differs from the export manifest (% rows, expected 110963); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.market_id::text, '\N'), coalesce(t.trade_id::text, '\N'), coalesce(t.created_time::text, '\N'), coalesce(t.yes_price::text, '\N'), coalesce(t.count::text, '\N'), coalesce(t.taker_side::text, '\N'), coalesce(t.source::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_trades t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 64306 OR v_md5 IS DISTINCT FROM '5b0d42841e724748da0594fa20a30260' THEN
        RAISE EXCEPTION 'SELFTEST FAILED: kalshi_trades differs from the export manifest (% rows, expected 64306); nothing dropped', v_rows;
    END IF;

    -- the check sees one added row
    INSERT INTO public.kalshi_markets (ticker, event_ticker, series_ticker, sport, kickoff, kickoff_source)
    VALUES ('SELFTEST-109', 'SELFTEST', 'SELFTEST', 'nfl', now(), 'selftest');
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.ticker::text, '\N'), coalesce(t.event_ticker::text, '\N'), coalesce(t.series_ticker::text, '\N'), coalesce(t.sport::text, '\N'), coalesce(t.game_id::text, '\N'), coalesce(t.kickoff::text, '\N'), coalesce(t.kickoff_source::text, '\N'), coalesce(t.floor_strike::text, '\N'), coalesce(t.title::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_markets t
      INTO v_rows, v_md5;
    IF v_rows = 13710 OR v_md5 = '642abc5c3c0199490b2acf0c2edc498e' THEN
        RAISE EXCEPTION 'SELFTEST FAILED: the check did not see an added row';
    END IF;

    DROP TABLE public.kalshi_trades, public.kalshi_candles,
               public.kalshi_settlements, public.kalshi_markets;
    DROP FUNCTION public.kalshi_candle_pregame(), public.kalshi_trade_pregame();
    SELECT count(*) INTO v_n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname IN ('kalshi_markets', 'kalshi_settlements', 'kalshi_candles', 'kalshi_trades');
    IF v_n <> 0 THEN
        RAISE EXCEPTION 'SELFTEST FAILED: % archive tables survived', v_n;
    END IF;
    SELECT count(*) INTO v_n FROM pg_trigger WHERE NOT tgisinternal
       AND tgrelid = 'public.commitments'::regclass AND tgenabled = 'O';
    IF v_n = 0 OR to_regprocedure('public.reject_mutation()') IS NULL
       OR to_regprocedure('public.reject_truncate()') IS NULL
       OR to_regclass('public.kalshi_board') IS NULL THEN
        RAISE EXCEPTION 'SELFTEST FAILED: the drop reached something it must not';
    END IF;
    RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '109 self-test passed (rolled back)';
END
$$;

-- ===================================================================== 2 the check: refuse on any difference
DO $$
DECLARE
    v_rows bigint;
    v_md5  text;
BEGIN
    PERFORM set_config('TimeZone', 'UTC', true);
    PERFORM set_config('DateStyle', 'ISO, MDY', true);
    PERFORM set_config('extra_float_digits', '1', true);
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.ticker::text, '\N'), coalesce(t.event_ticker::text, '\N'), coalesce(t.series_ticker::text, '\N'), coalesce(t.sport::text, '\N'), coalesce(t.game_id::text, '\N'), coalesce(t.kickoff::text, '\N'), coalesce(t.kickoff_source::text, '\N'), coalesce(t.floor_strike::text, '\N'), coalesce(t.title::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_markets t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 13710 OR v_md5 IS DISTINCT FROM '642abc5c3c0199490b2acf0c2edc498e' THEN
        RAISE EXCEPTION '109: kalshi_markets differs from the export manifest (% rows, expected 13710); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.market_id::text, '\N'), coalesce(t.result::text, '\N'), coalesce(t.settlement_value::text, '\N'), coalesce(t.settlement_ts::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_settlements t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 13710 OR v_md5 IS DISTINCT FROM 'b23381e1fdd9a7b382bd07c3d58a768f' THEN
        RAISE EXCEPTION '109: kalshi_settlements differs from the export manifest (% rows, expected 13710); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.market_id::text, '\N'), coalesce(t.period_minutes::text, '\N'), coalesce(t.end_period_ts::text, '\N'), coalesce(t.yes_bid_open::text, '\N'), coalesce(t.yes_bid_high::text, '\N'), coalesce(t.yes_bid_low::text, '\N'), coalesce(t.yes_bid_close::text, '\N'), coalesce(t.yes_ask_open::text, '\N'), coalesce(t.yes_ask_high::text, '\N'), coalesce(t.yes_ask_low::text, '\N'), coalesce(t.yes_ask_close::text, '\N'), coalesce(t.trade_open::text, '\N'), coalesce(t.trade_high::text, '\N'), coalesce(t.trade_low::text, '\N'), coalesce(t.trade_close::text, '\N'), coalesce(t.volume::text, '\N'), coalesce(t.open_interest::text, '\N'), coalesce(t.source::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_candles t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 110963 OR v_md5 IS DISTINCT FROM '8114fd642533542ccb8ddf14de4d33ca' THEN
        RAISE EXCEPTION '109: kalshi_candles differs from the export manifest (% rows, expected 110963); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.market_id::text, '\N'), coalesce(t.trade_id::text, '\N'), coalesce(t.created_time::text, '\N'), coalesce(t.yes_price::text, '\N'), coalesce(t.count::text, '\N'), coalesce(t.taker_side::text, '\N'), coalesce(t.source::text, '\N'), coalesce(t.captured_at::text, '\N')), E'\n' ORDER BY t.id), '')) FROM public.kalshi_trades t
      INTO v_rows, v_md5;
    IF v_rows IS DISTINCT FROM 64306 OR v_md5 IS DISTINCT FROM '5b0d42841e724748da0594fa20a30260' THEN
        RAISE EXCEPTION '109: kalshi_trades differs from the export manifest (% rows, expected 64306); nothing dropped', v_rows;
    END IF;
END
$$;

-- ===================================================================== 3 the drop
DROP TABLE public.kalshi_trades, public.kalshi_candles,
           public.kalshi_settlements, public.kalshi_markets;
DROP FUNCTION public.kalshi_candle_pregame(), public.kalshi_trade_pregame();

INSERT INTO migration_log (name) VALUES ('109_props_archive_drop')
ON CONFLICT (name) DO NOTHING;
