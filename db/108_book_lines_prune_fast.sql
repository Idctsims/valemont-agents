-- db/108_book_lines_prune_fast.sql
--
-- book_lines_prune (db/073) in one pass. The consensus job has failed on every
-- run since 2026-12-06 (25 in a row by Dec 19): "canceling statement due to
-- statement timeout ... SQL function book_lines_prune". The prune is the job's
-- first write, so nothing after it (leg_consensus, book_lines) was stored.
--
-- Why it got slow: db/073's DELETE kept a row with
--   NOT EXISTS (SELECT 1 FROM keep WHERE keep.t = l.ctid)
-- and the planner, estimating the five-column match (subject IS NOT DISTINCT
-- FROM ...) at 1 row, planned it as a nested-loop anti join whose inner side
-- is the whole keep computation (a merge join and a sort over the table), run
-- again for every candidate row. Collapsed past games stay "due" forever, so
-- every run re-checked all history: quadratic in the table. At 27,191 rows
-- (25,572 keys, Dec 19) a local PG 17 copy ran it for over 10 minutes, against
-- production's 2-minute statement_timeout.
--
-- The new body reads the table once: per (game, market, subject, book,
-- source), the latest row's starts_at (first_value), then the last row fetched
-- before it (row_number over the key and "before the start"); the rest of a
-- due key's rows are deleted by ctid. Same rule, same result, same signature
-- and grants: a key whose latest start + 6 h has passed keeps only its last
-- row fetched before that start (none, if it has none); a key not yet due is
-- untouched; test and real rows never meet. Window partitions group NULL
-- subjects together, as db/073's IS NOT DISTINCT FROM did.
--
-- Checked before the paste on a local PG 17 copy of production's book_lines
-- (read as valemont_readonly, Dec 19): the remaining rows equal db/073's row
-- for row, and timings are in the PR.
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

CREATE OR REPLACE FUNCTION public.book_lines_prune(p_is_test boolean DEFAULT false)
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH r AS (
        SELECT l.ctid AS t, l.sports_event_id, l.market, l.subject, l.book, l.source, l.fetched_at,
               first_value(l.starts_at) OVER (
                   PARTITION BY l.sports_event_id, l.market, l.subject, l.book, l.source
                   ORDER BY l.fetched_at DESC) AS key_start
          FROM public.book_lines l
         WHERE l.is_test = p_is_test
    ),
    ranked AS (
        SELECT r.t, r.key_start, r.fetched_at < r.key_start AS pre,
               row_number() OVER (
                   PARTITION BY r.sports_event_id, r.market, r.subject, r.book, r.source,
                                r.fetched_at < r.key_start
                   ORDER BY r.fetched_at DESC) AS n
          FROM r
    ),
    doomed AS (
        SELECT ranked.t FROM ranked
         WHERE ranked.key_start + interval '6 hours' < now()
           AND NOT (ranked.pre AND ranked.n = 1)
    ),
    del AS (
        DELETE FROM public.book_lines l
         USING doomed d
         WHERE l.ctid = d.t
        RETURNING 1
    )
    SELECT count(*)::integer FROM del;
$$;

COMMENT ON FUNCTION public.book_lines_prune(boolean) IS
    'Collapses each past (game, market, subject, book, source) to its last row fetched before the start, once '
    'start + 6 h has passed; returns rows deleted. One pass (window functions). db/073, rewritten db/108.';

REVOKE ALL ON FUNCTION public.book_lines_prune(boolean) FROM PUBLIC, anon, authenticated;

INSERT INTO migration_log (name) VALUES ('108_book_lines_prune_fast')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== self-test
-- Run on paste, rolled back ('selftest-rollback'). Game ids are negative: no
-- real row has one. Past game -108001 started 7 h ago; -108002 starts in 2 h.
DO $$
DECLARE
    v_past  timestamptz := now() - interval '7 hours';
    v_soon  timestamptz := now() + interval '2 hours';
    v_n     integer;
    v_row   record;
BEGIN
    BEGIN
        INSERT INTO public.book_lines (sports_event_id, starts_at, fetched_at, source, league, market, subject, book,
                                       line, price_a, price_b, p_a, is_test)
        VALUES
            -- A past total (NULL subject): two pre-start moves and one after.
            (-108001, v_past, v_past - interval '3 hours', 'o', 'nba', 'total', NULL, 'draftkings', 221.5, -110, -110, 0.5, false),
            (-108001, v_past, v_past - interval '2 hours', 'o', 'nba', 'total', NULL, 'draftkings', 222.5, -110, -110, 0.5, false),
            (-108001, v_past, v_past + interval '30 minutes', 'o', 'nba', 'total', NULL, 'draftkings', 225.5, -110, -110, 0.5, false),
            -- The same total from the other source: its own key.
            (-108001, v_past, v_past - interval '1 hour', 'e', 'nba', 'total', NULL, 'draftkings', 223.5, -110, -110, 0.5, false),
            -- A past moneyline with one row: kept.
            (-108001, v_past, v_past - interval '2 hours', 'o', 'nba', 'ml', 'AAA', 'fanduel', NULL, -160, 135, 0.6012, false),
            -- A past spread seen only after the start: nothing to keep (db/073's rule).
            (-108001, v_past, v_past + interval '1 hour', 'o', 'nba', 'spread', 'AAA', 'fanduel', -3.5, -110, -110, 0.5, false),
            (-108001, v_past, v_past + interval '2 hours', 'o', 'nba', 'spread', 'AAA', 'fanduel', -4.5, -110, -110, 0.5, false),
            -- An upcoming game: untouched.
            (-108002, v_soon, now() - interval '1 hour', 'o', 'nba', 'total', NULL, 'draftkings', 210.5, -110, -110, 0.5, false),
            (-108002, v_soon, now(), 'o', 'nba', 'total', NULL, 'draftkings', 211.5, -115, -105, 0.52, false),
            -- Test rows of the past total: never touched by a real prune.
            (-108001, v_past, v_past - interval '3 hours', 'o', 'nba', 'total', NULL, 'draftkings', 221.5, -110, -110, 0.5, true),
            (-108001, v_past, v_past + interval '30 minutes', 'o', 'nba', 'total', NULL, 'draftkings', 225.5, -110, -110, 0.5, true);

        -- Real prune: the total's earlier pre-start row and its post-start row
        -- (2), and both spread rows (2): 4. Other real rows may exist; only
        -- this test's rows are read back.
        v_n := public.book_lines_prune();
        IF v_n < 4 THEN RAISE EXCEPTION 'SELFTEST FAILED: the collapse deleted % (at least 4)', v_n; END IF;
        SELECT count(*) AS n, min(line) AS line, min(fetched_at) AS at INTO v_row
          FROM public.book_lines WHERE sports_event_id = -108001 AND market = 'total' AND source = 'o' AND NOT is_test;
        IF v_row.n <> 1 OR v_row.line <> 222.5 OR v_row.at <> v_past - interval '2 hours' THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the collapsed total reads %', v_row;
        END IF;
        IF (SELECT count(*) FROM public.book_lines WHERE sports_event_id = -108001 AND market = 'total' AND source = 'e') <> 1
           OR (SELECT count(*) FROM public.book_lines WHERE sports_event_id = -108001 AND market = 'ml') <> 1
           OR (SELECT count(*) FROM public.book_lines WHERE sports_event_id = -108001 AND market = 'spread') <> 0
           OR (SELECT count(*) FROM public.book_lines WHERE sports_event_id = -108002) <> 2
           OR (SELECT count(*) FROM public.book_lines WHERE sports_event_id = -108001 AND is_test) <> 2 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the collapse kept or deleted the wrong rows';
        END IF;
        -- Idempotent for this test's rows.
        PERFORM public.book_lines_prune();
        IF (SELECT count(*) FROM public.book_lines WHERE sports_event_id IN (-108001, -108002) AND NOT is_test) <> 5 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a second collapse changed the kept rows';
        END IF;
        -- The test prune: only test rows, the pre-start one kept.
        PERFORM public.book_lines_prune(true);
        IF (SELECT count(*) FROM public.book_lines WHERE sports_event_id = -108001 AND is_test) <> 1
           OR (SELECT line FROM public.book_lines WHERE sports_event_id = -108001 AND is_test) <> 221.5
           OR (SELECT count(*) FROM public.book_lines WHERE sports_event_id IN (-108001, -108002) AND NOT is_test) <> 5 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the test collapse';
        END IF;
        -- Grants unchanged: no API role runs it.
        IF has_function_privilege('authenticated', 'public.book_lines_prune(boolean)', 'EXECUTE')
           OR has_function_privilege('anon', 'public.book_lines_prune(boolean)', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: an API role may run book_lines_prune';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '108 self-test passed (rolled back)';
END
$$;
