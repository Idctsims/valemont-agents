-- db/102_m5_drop.sql
--
-- M5 is done (docs/research/m5_dec3_plan.md §2 step 4): its 28 board snapshots
-- (db/084, Nov 19 pm to Dec 3 am) were exported on 2026-12-03 at 16:38:54 UTC
-- by workers/scripts/research/m5_export.py, read only, to gzipped CSV in
-- research_data/m5/ and to Storage (nfl-props-archive, research/m5/2026-12-03/),
-- each file's row count and md5 rebuilt from the file and equal to the
-- database's. docs/research/m5_export_manifest.json holds them:
--
--   research_board_snapshots              28 rows  md5 9a7c18cd586fabac6ed3aba643b75957
--   research_board_snapshot_events     31782 rows  md5 45924f393fc13dc7a22e78f088f7e8c5
--   research_board_snapshot_legs      489861 rows  md5 299393e5d8e584e04cf0919ffd0271ba
--   research_board_eligibility          1079 rows  md5 1cd7d4bd74ab58eca46e310bdb818aa9
--
-- This file recomputes each table's count and md5 the export's way (every
-- column's ::text, a boolean as t / f, NULL as \N, joined by \x1f, rows by \n in
-- the table's key order; TimeZone UTC, DateStyle ISO, extra_float_digits 1) and
-- REFUSES, dropping nothing, if any differs. Then it drops the four tables
-- (their triggers and policies go with them) and db/084's three functions, and
-- retires the board_snapshot job_health row (db/023's way), whose worker job
-- the same release removes. No guard is disabled first: DROP TABLE is not
-- something the guard refuses. Generated from the export's own expressions
-- (m5_export.SOURCES, text_of) and the committed manifest.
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
        -- (a) the four tables equal the manifest
        SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.slot::text, '\N'), coalesce(t.slot_date::text, '\N'), coalesce(t.taken_at::text, '\N'), coalesce(t.board_at::text, '\N'), coalesce(t.events::text, '\N'), coalesce(t.legs::text, '\N'), coalesce(t.bytes::text, '\N'), coalesce(t.ms::text, '\N'), coalesce(CASE WHEN t.is_test THEN 't' WHEN NOT t.is_test THEN 'f' END, '\N')), E'\n' ORDER BY t.id), '')) FROM public.research_board_snapshots t
          INTO v_rows, v_md5;
        IF v_rows <> 28 OR v_md5 <> '9a7c18cd586fabac6ed3aba643b75957' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: research_board_snapshots differs from the manifest';
        END IF;
        SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.snapshot_id::text, '\N'), coalesce(t.idx::text, '\N'), coalesce(t.event_ticker::text, '\N'), coalesce(t.game_ticker::text, '\N'), coalesce(t.series_ticker::text, '\N'), coalesce(t.sport::text, '\N'), coalesce(t.starts_in_min::text, '\N'), coalesce(t.combo_size_max::text, '\N'), coalesce(CASE WHEN t.combo_yes_only THEN 't' WHEN NOT t.combo_yes_only THEN 'f' END, '\N'), coalesce(CASE WHEN t.mutually_exclusive THEN 't' WHEN NOT t.mutually_exclusive THEN 'f' END, '\N'), coalesce(t.kalshi_age_s::text, '\N')), E'\n' ORDER BY t.snapshot_id, t.idx), '')) FROM public.research_board_snapshot_events t
          INTO v_rows, v_md5;
        IF v_rows <> 31782 OR v_md5 <> '45924f393fc13dc7a22e78f088f7e8c5' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: research_board_snapshot_events differs from the manifest';
        END IF;
        SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.snapshot_id::text, '\N'), coalesce(t.event_idx::text, '\N'), coalesce(t.tail::text, '\N'), coalesce(t.kind::text, '\N'), coalesce(t.stat::text, '\N'), coalesce(t.team::text, '\N'), coalesce(t.line::text, '\N'), coalesce(t.yes_bid::text, '\N'), coalesce(t.yes_ask::text, '\N'), coalesce(t.fee_yes::text, '\N'), coalesce(t.fee_no::text, '\N'), coalesce(t.p::text, '\N'), coalesce(t.tier::text, '\N')), E'\n' ORDER BY t.snapshot_id, t.event_idx, t.tail COLLATE "C"), '')) FROM public.research_board_snapshot_legs t
          INTO v_rows, v_md5;
        IF v_rows <> 489861 OR v_md5 <> '299393e5d8e584e04cf0919ffd0271ba' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: research_board_snapshot_legs differs from the manifest';
        END IF;
        SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.snapshot_id::text, '\N'), coalesce(t.sport::text, '\N'), coalesce(t.hours_band::text, '\N'), coalesce(t.events::text, '\N'), coalesce(t.eligible_events::text, '\N'), coalesce(t.markets::text, '\N'), coalesce(t.eligible_markets::text, '\N')), E'\n' ORDER BY t.snapshot_id, t.sport COLLATE "C", t.hours_band), '')) FROM public.research_board_eligibility t
          INTO v_rows, v_md5;
        IF v_rows <> 1079 OR v_md5 <> '1cd7d4bd74ab58eca46e310bdb818aa9' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: research_board_eligibility differs from the manifest';
        END IF;

        -- (b) the check sees a change: one more (test) snapshot row moves the count and md5
        INSERT INTO public.research_board_snapshots (slot, slot_date, is_test) VALUES ('am', DATE '2000-01-01', true);
        SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.slot::text, '\N'), coalesce(t.slot_date::text, '\N'), coalesce(t.taken_at::text, '\N'), coalesce(t.board_at::text, '\N'), coalesce(t.events::text, '\N'), coalesce(t.legs::text, '\N'), coalesce(t.bytes::text, '\N'), coalesce(t.ms::text, '\N'), coalesce(CASE WHEN t.is_test THEN 't' WHEN NOT t.is_test THEN 'f' END, '\N')), E'\n' ORDER BY t.id), '')) FROM public.research_board_snapshots t
          INTO v_rows, v_md5;
        IF v_rows = 28 OR v_md5 = '9a7c18cd586fabac6ed3aba643b75957' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the check did not see an added row';
        END IF;

        -- (c) the drop leaves no table, no function, and the job retired
        DROP TABLE public.research_board_eligibility, public.research_board_snapshot_legs,
                   public.research_board_snapshot_events, public.research_board_snapshots;
        DROP FUNCTION public.research_board_snapshot_take(text, boolean, integer),
                      public.research_board_snapshot_prune(boolean),
                      public.research_board_snapshot_guard();
        UPDATE public.job_health SET retired_at = now(), updated_at = now()
         WHERE job = 'board_snapshot' AND retired_at IS NULL;
        IF to_regclass('public.research_board_snapshots') IS NOT NULL
           OR to_regclass('public.research_board_snapshot_events') IS NOT NULL
           OR to_regclass('public.research_board_snapshot_legs') IS NOT NULL
           OR to_regclass('public.research_board_eligibility') IS NOT NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a research_board table survived';
        END IF;
        SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname LIKE 'research\_board\_snapshot%';
        IF v_n <> 0 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: % research_board_snapshot functions survived', v_n;
        END IF;
        IF EXISTS (SELECT 1 FROM public.job_health WHERE job = 'board_snapshot' AND retired_at IS NULL) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: board_snapshot not retired';
        END IF;
        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '102 self-test passed (rolled back)';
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
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.id::text, '\N'), coalesce(t.slot::text, '\N'), coalesce(t.slot_date::text, '\N'), coalesce(t.taken_at::text, '\N'), coalesce(t.board_at::text, '\N'), coalesce(t.events::text, '\N'), coalesce(t.legs::text, '\N'), coalesce(t.bytes::text, '\N'), coalesce(t.ms::text, '\N'), coalesce(CASE WHEN t.is_test THEN 't' WHEN NOT t.is_test THEN 'f' END, '\N')), E'\n' ORDER BY t.id), '')) FROM public.research_board_snapshots t
      INTO v_rows, v_md5;
    IF v_rows <> 28 OR v_md5 <> '9a7c18cd586fabac6ed3aba643b75957' THEN
        RAISE EXCEPTION '102: research_board_snapshots differs from the export manifest (% rows, expected 28); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.snapshot_id::text, '\N'), coalesce(t.idx::text, '\N'), coalesce(t.event_ticker::text, '\N'), coalesce(t.game_ticker::text, '\N'), coalesce(t.series_ticker::text, '\N'), coalesce(t.sport::text, '\N'), coalesce(t.starts_in_min::text, '\N'), coalesce(t.combo_size_max::text, '\N'), coalesce(CASE WHEN t.combo_yes_only THEN 't' WHEN NOT t.combo_yes_only THEN 'f' END, '\N'), coalesce(CASE WHEN t.mutually_exclusive THEN 't' WHEN NOT t.mutually_exclusive THEN 'f' END, '\N'), coalesce(t.kalshi_age_s::text, '\N')), E'\n' ORDER BY t.snapshot_id, t.idx), '')) FROM public.research_board_snapshot_events t
      INTO v_rows, v_md5;
    IF v_rows <> 31782 OR v_md5 <> '45924f393fc13dc7a22e78f088f7e8c5' THEN
        RAISE EXCEPTION '102: research_board_snapshot_events differs from the export manifest (% rows, expected 31782); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.snapshot_id::text, '\N'), coalesce(t.event_idx::text, '\N'), coalesce(t.tail::text, '\N'), coalesce(t.kind::text, '\N'), coalesce(t.stat::text, '\N'), coalesce(t.team::text, '\N'), coalesce(t.line::text, '\N'), coalesce(t.yes_bid::text, '\N'), coalesce(t.yes_ask::text, '\N'), coalesce(t.fee_yes::text, '\N'), coalesce(t.fee_no::text, '\N'), coalesce(t.p::text, '\N'), coalesce(t.tier::text, '\N')), E'\n' ORDER BY t.snapshot_id, t.event_idx, t.tail COLLATE "C"), '')) FROM public.research_board_snapshot_legs t
      INTO v_rows, v_md5;
    IF v_rows <> 489861 OR v_md5 <> '299393e5d8e584e04cf0919ffd0271ba' THEN
        RAISE EXCEPTION '102: research_board_snapshot_legs differs from the export manifest (% rows, expected 489861); nothing dropped', v_rows;
    END IF;
    SELECT count(*), md5(coalesce(string_agg(concat_ws(E'\x1f', coalesce(t.snapshot_id::text, '\N'), coalesce(t.sport::text, '\N'), coalesce(t.hours_band::text, '\N'), coalesce(t.events::text, '\N'), coalesce(t.eligible_events::text, '\N'), coalesce(t.markets::text, '\N'), coalesce(t.eligible_markets::text, '\N')), E'\n' ORDER BY t.snapshot_id, t.sport COLLATE "C", t.hours_band), '')) FROM public.research_board_eligibility t
      INTO v_rows, v_md5;
    IF v_rows <> 1079 OR v_md5 <> '1cd7d4bd74ab58eca46e310bdb818aa9' THEN
        RAISE EXCEPTION '102: research_board_eligibility differs from the export manifest (% rows, expected 1079); nothing dropped', v_rows;
    END IF;
END
$$;

-- ===================================================================== 3 the drop
DROP TABLE public.research_board_eligibility, public.research_board_snapshot_legs,
           public.research_board_snapshot_events, public.research_board_snapshots;
DROP FUNCTION public.research_board_snapshot_take(text, boolean, integer),
              public.research_board_snapshot_prune(boolean),
              public.research_board_snapshot_guard();

UPDATE public.job_health SET retired_at = now(), updated_at = now()
 WHERE job = 'board_snapshot' AND retired_at IS NULL;

INSERT INTO migration_log (name) VALUES ('102_m5_drop')
ON CONFLICT (name) DO NOTHING;
