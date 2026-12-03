-- db/105_kalshi_one_call_per_link.sql
--
-- One signed Kalshi call per "Get Kalshi link", ever (db/104's follow-up; the
-- branch review, 2026-12-03). The worker records a call (kalshi_signed_calls)
-- and commits it BEFORE signing; a retry of the job, a worker that died
-- between the record and the settle, or a second worker running the same job
-- would otherwise record and sign again. With this index the second record
-- fails, so nothing is signed: the worker then settles the link failed and the
-- owner's next tap is a new link. The worker also checks first
-- (ledger.combo_link_calls), which gives the owner a readable reason; this
-- index is what makes it hold under a race.
--
-- An index only: no table, function or trigger changes. db/104's rows: 0 calls
-- on production when written, so the index builds on any copy.
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

CREATE UNIQUE INDEX IF NOT EXISTS kalshi_signed_calls_one_per_link ON public.kalshi_signed_calls (link_id);
COMMENT ON INDEX public.kalshi_signed_calls_one_per_link IS
    'One signed Kalshi call per combo link, ever: a retry or a second worker cannot sign again. db/105.';

INSERT INTO migration_log (name) VALUES ('105_kalshi_one_call_per_link')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== self-test
-- Run on paste, rolled back ('selftest-rollback'): a link of the test parlay
-- agent (_e2e_parlays, db/091) takes one recorded call and refuses a second.
DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_pa     smallint := (SELECT id FROM public.agents WHERE slug = '_e2e_parlays');
    v_run    bigint;
    v_c      bigint;
    v_id     bigint;
    v_refused boolean := false;
BEGIN
    BEGIN
        IF v_owner IS NULL OR v_pa IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: fixtures missing (owner %, _e2e_parlays %)', v_owner, v_pa;
        END IF;
        INSERT INTO public.runs (agent_id, notes) VALUES (v_pa, 'db/105 self-test') RETURNING id INTO v_run;
        INSERT INTO public.commitments (agent_id, run_id, kind, thesis, payload, resolves_after, closes_at)
        VALUES (v_pa, v_run, 'event_contract', 'db/105 self-test', '{}'::jsonb, now() + interval '1 day',
                now() + interval '3 hours') RETURNING id INTO v_c;
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
        INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_c) RETURNING id INTO v_id;

        INSERT INTO public.kalshi_signed_calls (link_id, method, path)
        VALUES (v_id, 'POST', '/trade-api/v2/multivariate_event_collections/KXMVETEST');
        BEGIN
            INSERT INTO public.kalshi_signed_calls (link_id, method, path)
            VALUES (v_id, 'POST', '/trade-api/v2/multivariate_event_collections/KXMVETEST');
        EXCEPTION WHEN unique_violation THEN
            v_refused := true;
        END;
        IF NOT v_refused THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a second signed call for one link was accepted';
        END IF;
        IF (SELECT count(*) FROM public.kalshi_signed_calls WHERE link_id = v_id) <> 1 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: one call expected';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '105 self-test passed (rolled back)';
END
$$;
