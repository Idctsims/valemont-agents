-- db/114_goal_progress_dailies.sql
--
-- The Goals skyline (owner-approved mock, 2026-12-29): goals that count, and daily goals.
--
--   goals.target, goals.progress   "32 of 50". Every goal so far is 0 of 1, which reads as
--     before: open until it is marked done. The owner may write both; status stays the word
--     on whether a goal is done. A carried goal keeps its count (db/022's carry functions,
--     plus these two columns; everything else in them is unchanged).
--   daily_goals    something done every day (journal, treadmill). Removing one archives it,
--     so the days already kept stay.
--   daily_checks   one row per daily per day done. The database sets the day to the owner's
--     today (goal_local_today) and refuses any other, so a streak can't be filled in later.
--     Un-ticking deletes today's row; an earlier day can't be touched.
--
-- App tables, like goals: RLS, the owner only, nothing for anon.
-- Prerequisites: db/020 (is_owner), db/021 (goal_local_today), db/022.
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

-- ===================================================================== 1. goals that count
ALTER TABLE goals
    ADD COLUMN IF NOT EXISTS target   INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS progress INTEGER NOT NULL DEFAULT 0;
ALTER TABLE goals DROP CONSTRAINT IF EXISTS goals_target_range;
ALTER TABLE goals ADD CONSTRAINT goals_target_range CHECK (target BETWEEN 1 AND 1000000);
ALTER TABLE goals DROP CONSTRAINT IF EXISTS goals_progress_range;
ALTER TABLE goals ADD CONSTRAINT goals_progress_range CHECK (progress BETWEEN 0 AND target);
GRANT UPDATE (target, progress) ON goals TO authenticated;

CREATE OR REPLACE FUNCTION public.carry_over_goals(p_horizon text, p_from date)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_next  date;
    v_today date := public.goal_local_today();
    v_count integer;
BEGIN
    IF p_horizon IS NULL OR p_horizon NOT IN ('weekly', 'monthly') THEN
        RAISE EXCEPTION 'carry_over_goals: horizon must be weekly or monthly, got %', p_horizon;
    END IF;
    IF p_from IS NULL THEN
        RAISE EXCEPTION 'carry_over_goals: from date is required';
    END IF;
    IF p_horizon = 'weekly' AND extract(isodow FROM p_from) <> 1 THEN
        RAISE EXCEPTION 'carry_over_goals: % is not a Monday', p_from;
    END IF;
    IF p_horizon = 'monthly' AND extract(day FROM p_from) <> 1 THEN
        RAISE EXCEPTION 'carry_over_goals: % is not the 1st of a month', p_from;
    END IF;

    v_next := public.goal_next_period(p_horizon, p_from);
    IF v_next > v_today THEN
        RAISE EXCEPTION 'carry_over_goals: the % period starting % has not ended (it ends when % begins; local date is %)',
            p_horizon, p_from, v_next, v_today;
    END IF;

    INSERT INTO public.goals (owner_id, title, notes, horizon, area, period_start,
                              carried_from, carry_count, sort_order, venture_id, target, progress)
    SELECT g.owner_id, g.title, g.notes, g.horizon, g.area, v_next,
           g.id, g.carry_count + 1, g.sort_order, g.venture_id, g.target, g.progress
      FROM public.goals g
     WHERE g.horizon = p_horizon
       AND g.period_start = p_from
       AND g.status = 'open'
     ORDER BY g.sort_order, g.created_at
    ON CONFLICT (carried_from) DO NOTHING;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.carry_goal(p_goal uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_count integer;
BEGIN
    INSERT INTO public.goals (owner_id, title, notes, horizon, area, period_start,
                              carried_from, carry_count, sort_order, venture_id, target, progress)
    SELECT g.owner_id, g.title, g.notes, g.horizon, g.area,
           public.goal_next_period(g.horizon, g.period_start),
           g.id, g.carry_count + 1, g.sort_order, g.venture_id, g.target, g.progress
      FROM public.goals g
     WHERE g.id = p_goal
       AND g.status = 'open'
       AND g.horizon IN ('weekly', 'monthly')
    ON CONFLICT (carried_from) DO NOTHING;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 AND NOT EXISTS (SELECT 1 FROM public.goals WHERE carried_from = p_goal) THEN
        RAISE EXCEPTION 'carry_goal: % is not an open weekly or monthly goal you can see', p_goal;
    END IF;
    RETURN v_count;
END;
$$;

-- ===================================================================== 2. daily goals
CREATE TABLE IF NOT EXISTS daily_goals (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id     UUID        NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE RESTRICT,
    title        TEXT        NOT NULL CONSTRAINT daily_goals_title_length CHECK (char_length(title) BETWEEN 1 AND 60),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    archived_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS daily_checks (
    daily_id    UUID        NOT NULL REFERENCES daily_goals (id) ON DELETE RESTRICT,
    day         DATE        NOT NULL DEFAULT public.goal_local_today(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (daily_id, day)
);
CREATE INDEX IF NOT EXISTS daily_checks_day ON daily_checks (day);

ALTER TABLE daily_goals  ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON daily_goals, daily_checks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON daily_goals TO authenticated;
GRANT UPDATE (title, archived_at) ON daily_goals TO authenticated;
GRANT SELECT, INSERT, DELETE ON daily_checks TO authenticated;
GRANT SELECT ON daily_goals, daily_checks TO valemont_readonly;

DROP POLICY IF EXISTS daily_goals_owner ON daily_goals;
CREATE POLICY daily_goals_owner ON daily_goals
    FOR ALL TO authenticated
    USING ((SELECT public.is_owner()) AND owner_id = (SELECT auth.uid()))
    WITH CHECK ((SELECT public.is_owner()) AND owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS daily_checks_read ON daily_checks;
CREATE POLICY daily_checks_read ON daily_checks
    FOR SELECT TO authenticated
    USING ((SELECT public.is_owner()));

-- Today only, and only for a daily still on the page.
DROP POLICY IF EXISTS daily_checks_tick ON daily_checks;
CREATE POLICY daily_checks_tick ON daily_checks
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_owner()) AND day = (SELECT public.goal_local_today())
                AND EXISTS (SELECT 1 FROM public.daily_goals d WHERE d.id = daily_id AND d.archived_at IS NULL));

DROP POLICY IF EXISTS daily_checks_untick ON daily_checks;
CREATE POLICY daily_checks_untick ON daily_checks
    FOR DELETE TO authenticated
    USING ((SELECT public.is_owner()) AND day = (SELECT public.goal_local_today()));

-- ===================================================================== 3. self-test
-- Run on paste, rolled back ('selftest-rollback').
DO $selftest$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_week   date := public.goal_local_today() - (extract(isodow FROM public.goal_local_today())::int - 1);
    v_goal   uuid;
    v_done   uuid;
    v_daily  uuid;
    v_n      integer;
    v_t      integer;
    v_p      integer;
BEGIN
    IF v_owner IS NULL THEN RAISE EXCEPTION 'SELFTEST: no owner in app_settings'; END IF;
    BEGIN
        PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
        SET LOCAL ROLE authenticated;

        -- a goal that counts, and its limits
        INSERT INTO public.goals (title, horizon, period_start, target) VALUES ('selftest 114', 'weekly', v_week - 7, 50) RETURNING id INTO v_goal;
        UPDATE public.goals SET progress = 32 WHERE id = v_goal;
        BEGIN
            UPDATE public.goals SET progress = 51 WHERE id = v_goal;
            RAISE EXCEPTION 'SELFTEST FAILED: progress past the target';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
            INSERT INTO public.goals (title, horizon, period_start, target) VALUES ('selftest 114', 'weekly', v_week, 0);
            RAISE EXCEPTION 'SELFTEST FAILED: a target of 0';
        EXCEPTION WHEN check_violation THEN NULL; END;

        -- both ways of carrying keep the count
        PERFORM public.carry_over_goals('weekly', v_week - 7);
        SELECT id, target, progress INTO v_done, v_t, v_p FROM public.goals WHERE carried_from = v_goal;
        IF (v_t, v_p) IS DISTINCT FROM (50, 32) THEN RAISE EXCEPTION 'SELFTEST FAILED: carry_over_goals kept % of %', v_p, v_t; END IF;
        PERFORM public.carry_goal(v_done);
        SELECT target, progress INTO v_t, v_p FROM public.goals WHERE carried_from = v_done;
        IF (v_t, v_p) IS DISTINCT FROM (50, 32) THEN RAISE EXCEPTION 'SELFTEST FAILED: carry_goal kept % of %', v_p, v_t; END IF;

        -- a daily, ticked once, today only
        INSERT INTO public.daily_goals (title) VALUES ('selftest 114') RETURNING id INTO v_daily;
        INSERT INTO public.daily_checks (daily_id) VALUES (v_daily);
        SELECT count(*) INTO v_n FROM public.daily_checks WHERE daily_id = v_daily AND day = public.goal_local_today();
        IF v_n <> 1 THEN RAISE EXCEPTION 'SELFTEST FAILED: the tick is not today''s'; END IF;
        BEGIN
            INSERT INTO public.daily_checks (daily_id) VALUES (v_daily);
            RAISE EXCEPTION 'SELFTEST FAILED: ticked twice in a day';
        EXCEPTION WHEN unique_violation THEN NULL; END;
        BEGIN
            INSERT INTO public.daily_checks (daily_id, day) VALUES (v_daily, public.goal_local_today() - 1);
            RAISE EXCEPTION 'SELFTEST FAILED: yesterday filled in';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;

        -- an earlier day can't be taken out; today can
        RESET ROLE;
        INSERT INTO public.daily_checks (daily_id, day) VALUES (v_daily, public.goal_local_today() - 1);
        SET LOCAL ROLE authenticated;
        DELETE FROM public.daily_checks WHERE daily_id = v_daily;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n <> 1 THEN RAISE EXCEPTION 'SELFTEST FAILED: unticking removed % days', v_n; END IF;
        BEGIN
            UPDATE public.daily_checks SET day = day - 1 WHERE daily_id = v_daily;
            RAISE EXCEPTION 'SELFTEST FAILED: a tick could be moved';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;

        -- a removed daily takes no more ticks
        UPDATE public.daily_goals SET archived_at = now() WHERE id = v_daily;
        BEGIN
            INSERT INTO public.daily_checks (daily_id) VALUES (v_daily);
            RAISE EXCEPTION 'SELFTEST FAILED: a removed daily was ticked';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;

        -- someone else signed in sees nothing and adds nothing
        PERFORM set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
        SELECT (SELECT count(*) FROM public.daily_goals) + (SELECT count(*) FROM public.daily_checks) INTO v_n;
        IF v_n <> 0 THEN RAISE EXCEPTION 'SELFTEST FAILED: a stranger reads % rows', v_n; END IF;
        RESET ROLE;
        IF has_table_privilege('anon', 'public.daily_goals', 'SELECT') OR has_table_privilege('anon', 'public.daily_checks', 'SELECT') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: anon can read the dailies';
        END IF;
        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'selftest-rollback' THEN RAISE; END IF;
    END;
    RAISE NOTICE '114 self-test passed (rolled back)';
END;
$selftest$;

INSERT INTO migration_log (name) VALUES ('114_goal_progress_dailies')
ON CONFLICT (name) DO NOTHING;
