-- db/106_kalshi_link_payout.sql
--
-- "Get Kalshi link" on a Bet $X to win $Y ticket (owner, 2026-12-04: "need to
-- add the get kalshi link to the build to a payout"; CLAUDE.md §1's exception
-- widened the same day to "a parlay ticket or a Bet $X to win $Y ticket the
-- owner tapped"; link only, no placed mark). The signer's one request is
-- unchanged; only what a link may point at grows.
--
--   kalshi_combo_links   a link now points at exactly one of:
--     * commitment_id: a parlay ticket (db/104, unchanged);
--     * payout_request_id + payout_ticket: ticket 0-2 of the owner's own
--       answered payout request (db/094). The guard copies that ticket's legs
--       into `legs` [{market_ticker, event_ticker, side}] from payout_answers,
--       never from the client; a leg's event is the answer's `e`, else the
--       board's (answers written before the worker sent `e`); a leg with
--       neither is refused. is_test is the answer's.
--     No foreign key to payout_requests: the 7-day prune (payout_prune) deletes
--     requests, and a link row is never deleted, so the link keeps its own copy
--     of the legs. One queued or answered link per payout ticket.
--
-- No other table, function or grant changes. The worker reads `legs` for a
-- payout link (core/ledger.py COMBO_LINK_REQUEST_SQL).
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

-- ===================================================================== 1. the columns
ALTER TABLE kalshi_combo_links ALTER COLUMN commitment_id DROP NOT NULL;
ALTER TABLE kalshi_combo_links ADD COLUMN IF NOT EXISTS payout_request_id BIGINT;
ALTER TABLE kalshi_combo_links ADD COLUMN IF NOT EXISTS payout_ticket SMALLINT;
ALTER TABLE kalshi_combo_links ADD COLUMN IF NOT EXISTS legs JSONB;

ALTER TABLE kalshi_combo_links DROP CONSTRAINT IF EXISTS kalshi_combo_links_one_source;
ALTER TABLE kalshi_combo_links ADD CONSTRAINT kalshi_combo_links_one_source
    CHECK ((commitment_id IS NULL) <> (payout_request_id IS NULL));
ALTER TABLE kalshi_combo_links DROP CONSTRAINT IF EXISTS kalshi_combo_links_payout_shape;
ALTER TABLE kalshi_combo_links ADD CONSTRAINT kalshi_combo_links_payout_shape
    CHECK ((payout_request_id IS NULL) = (payout_ticket IS NULL)
           AND (payout_request_id IS NULL) = (legs IS NULL)
           AND (payout_ticket IS NULL OR payout_ticket BETWEEN 0 AND 2)
           AND (legs IS NULL OR (jsonb_typeof(legs) = 'array' AND jsonb_array_length(legs) BETWEEN 1 AND 25)));

CREATE UNIQUE INDEX IF NOT EXISTS kalshi_combo_links_one_open_payout
    ON kalshi_combo_links (payout_request_id, payout_ticket) WHERE status IN ('queued', 'answered');
CREATE INDEX IF NOT EXISTS kalshi_combo_links_payout
    ON kalshi_combo_links (payout_request_id, payout_ticket, created_at DESC) WHERE payout_request_id IS NOT NULL;

COMMENT ON TABLE public.kalshi_combo_links IS
    'The owner''s "Get Kalshi link" on a parlay ticket (commitment_id) or a Bet $X to win $Y ticket '
    '(payout_request_id + payout_ticket, its legs copied from the answer by the guard). Always inserted queued; '
    'the worker settles it once (answered with the combo''s tickers and kalshi.com URL, or refused/failed with '
    'a reason). One queued or answered row per ticket. Never deleted. db/104, db/106.';

-- ===================================================================== 2. the guard
-- db/104's, plus the payout branch and its columns frozen on UPDATE.
CREATE OR REPLACE FUNCTION public.kalshi_combo_links_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_f      record;
    v_recent int;
    v_free   timestamptz;
    v_ticket jsonb;
    v_test   boolean;
    v_legs   jsonb;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.commitment_id IS NOT NULL THEN
            SELECT * INTO v_f FROM public.parlay_ticket_facts(NEW.commitment_id);
            IF NOT coalesce(v_f.is_parlay, false) THEN
                RAISE EXCEPTION 'kalshi_combo_links: not a parlay ticket';
            END IF;
            NEW.is_test := v_f.is_test;
            NEW.legs := NULL;
        ELSIF NEW.payout_request_id IS NOT NULL THEN
            SELECT a.tickets -> NEW.payout_ticket::int, a.is_test INTO v_ticket, v_test
              FROM public.payout_answers a JOIN public.payout_requests r ON r.id = a.request_id
             WHERE a.request_id = NEW.payout_request_id AND r.owner_id IS NOT DISTINCT FROM NEW.owner_id;
            IF v_ticket IS NULL OR jsonb_typeof(v_ticket -> 'legs') IS DISTINCT FROM 'array'
               OR jsonb_array_length(v_ticket -> 'legs') = 0 THEN
                RAISE EXCEPTION 'kalshi_combo_links: not a payout ticket';
            END IF;
            SELECT jsonb_agg(jsonb_build_object('market_ticker', g ->> 'm',
                                                'event_ticker', coalesce(g ->> 'e', b.event_ticker),
                                                'side', g ->> 'side') ORDER BY i)
              INTO v_legs
              FROM jsonb_array_elements(v_ticket -> 'legs') WITH ORDINALITY AS t(g, i)
              LEFT JOIN public.kalshi_board b ON b.market_ticker = g ->> 'm';
            IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_legs) x
                        WHERE x ->> 'market_ticker' IS NULL OR x ->> 'event_ticker' IS NULL
                           OR coalesce(x ->> 'side', '') NOT IN ('yes', 'no')) THEN
                RAISE EXCEPTION 'kalshi_combo_links: a leg is no longer on the Kalshi board';
            END IF;
            NEW.legs := v_legs;
            NEW.is_test := v_test;
        ELSE
            RAISE EXCEPTION 'kalshi_combo_links: no ticket';
        END IF;
        NEW.created_at := now();
        NEW.status := 'queued';
        NEW.reason := NULL;
        NEW.http_status := NULL;
        NEW.error_code := NULL;
        NEW.collection_ticker := NULL;
        NEW.combo_event_ticker := NULL;
        NEW.combo_market_ticker := NULL;
        NEW.url := NULL;
        NEW.settled_at := NULL;
        -- At most 20 requests in any 10 minutes per owner (db/077's rule). One
        -- owner's inserts queue on a lock, so the count is exact.
        PERFORM pg_advisory_xact_lock(hashtext('kalshi_combo_links_rate'), hashtext(coalesce(NEW.owner_id::text, '')));
        SELECT count(*), min(l.created_at) + interval '10 minutes' INTO v_recent, v_free
          FROM public.kalshi_combo_links l
         WHERE l.owner_id IS NOT DISTINCT FROM NEW.owner_id AND l.created_at > now() - interval '10 minutes';
        IF v_recent >= 20 THEN
            RAISE EXCEPTION 'kalshi_combo_links: at most 20 in 10 minutes; the next one frees up at % UTC',
                to_char(v_free AT TIME ZONE 'UTC', 'HH24:MI:SS');
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE: the worker settles a queued request, once.
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.commitment_id IS DISTINCT FROM OLD.commitment_id OR NEW.is_test IS DISTINCT FROM OLD.is_test
       OR NEW.payout_request_id IS DISTINCT FROM OLD.payout_request_id
       OR NEW.payout_ticket IS DISTINCT FROM OLD.payout_ticket OR NEW.legs IS DISTINCT FROM OLD.legs
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'kalshi_combo_links: a request''s ticket and identity never change';
    END IF;
    IF OLD.status <> 'queued' OR NEW.status NOT IN ('answered', 'refused', 'failed') THEN
        RAISE EXCEPTION 'kalshi_combo_links: a request settles once, from queued (% -> %)', OLD.status, NEW.status;
    END IF;
    NEW.settled_at := now();
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.kalshi_combo_links_guard() FROM PUBLIC, anon, authenticated;

INSERT INTO migration_log (name) VALUES ('106_kalshi_link_payout')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== 3. self-test
-- Run on paste, rolled back ('selftest-rollback'). The owner's session is
-- simulated as in db/104. Fixtures: two real payout requests of the owner with
-- answers (rolled back, so no job they queue is ever seen), one board market
-- for the board fallback, a test parlay commitment (db/104's path still
-- works) and one of the plain test agent (_test), which is not a parlay. A statement that writes is never read back in the same statement
-- (db/062's rule).
DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_pa     smallint := (SELECT id FROM public.agents WHERE slug = '_e2e_parlays');
    v_ta     smallint := (SELECT id FROM public.agents WHERE slug = '_test');
    v_rho    text := repeat('a', 64);
    v_con    text;
    v_trun   bigint;
    v_cx     bigint;
    v_bm     text;
    v_be     text;
    v_r1     bigint;
    v_r2     bigint;
    v_run    bigint;
    v_c      bigint;
    v_id     bigint;
    v_id2    bigint;
    v_n      int;
    v_row    record;
BEGIN
    BEGIN
        SELECT market_ticker, event_ticker INTO v_bm, v_be FROM public.kalshi_board ORDER BY market_ticker LIMIT 1;
        IF v_owner IS NULL OR v_pa IS NULL OR v_ta IS NULL OR v_bm IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: fixtures missing (owner %, _e2e_parlays %, _test %, a board market %)',
                v_owner, v_pa, v_ta, v_bm;
        END IF;
        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);

        INSERT INTO public.payout_requests (stake, payout) VALUES (10, 100) RETURNING id INTO v_r1;
        INSERT INTO public.payout_requests (stake, payout) VALUES (10, 200) RETURNING id INTO v_r2;
        -- r1: ticket 0 carries `e`; ticket 1 takes one event from the board; ticket 2 has a leg nowhere.
        INSERT INTO public.payout_answers (request_id, tickets, nearest, target_price, candidates, rho_version, compute_ms)
        VALUES (v_r1, jsonb_build_array(
                    jsonb_build_object('k', 2, 'legs', jsonb_build_array(
                        jsonb_build_object('m', 'KXSELFTEST-A-X', 'e', 'KXSELFTEST-A', 'side', 'yes'),
                        jsonb_build_object('m', 'KXSELFTEST-B-Y', 'e', 'KXSELFTEST-B', 'side', 'no'))),
                    jsonb_build_object('k', 2, 'legs', jsonb_build_array(
                        jsonb_build_object('m', 'KXSELFTEST-A-X', 'e', 'KXSELFTEST-A', 'side', 'yes'),
                        jsonb_build_object('m', v_bm, 'side', 'yes'))),
                    jsonb_build_object('k', 1, 'legs', jsonb_build_array(
                        jsonb_build_object('m', 'KXSELFTEST-NOWHERE-Z', 'side', 'yes')))),
                false, 0.1, 10, v_rho, 5);
        INSERT INTO public.payout_answers (request_id, tickets, nearest, target_price, candidates, rho_version, compute_ms)
        VALUES (v_r2, jsonb_build_array(jsonb_build_object('k', 1, 'legs', jsonb_build_array(
                    jsonb_build_object('m', 'KXSELFTEST-A-X', 'e', 'KXSELFTEST-A', 'side', 'yes')))),
                false, 0.05, 10, v_rho, 5);
        UPDATE public.payout_requests SET status = 'answered' WHERE id IN (v_r1, v_r2);

        -- ------------------------------------------------ 1. the legs come from the answer, never the client
        INSERT INTO public.kalshi_combo_links (payout_request_id, payout_ticket, legs, is_test, status, url)
        VALUES (v_r1, 0, '[{"market_ticker": "KXEVIL", "event_ticker": "KXEVIL", "side": "yes"}]'::jsonb, true,
                'answered', 'https://kalshi.com/markets/a/a/a')
        RETURNING id INTO v_id;
        SELECT status, url, is_test, legs, owner_id, commitment_id INTO v_row FROM public.kalshi_combo_links WHERE id = v_id;
        IF v_row.status <> 'queued' OR v_row.url IS NOT NULL OR v_row.is_test OR v_row.owner_id IS DISTINCT FROM v_owner
           OR v_row.commitment_id IS NOT NULL
           OR v_row.legs IS DISTINCT FROM '[{"market_ticker": "KXSELFTEST-A-X", "event_ticker": "KXSELFTEST-A", "side": "yes"},
                                           {"market_ticker": "KXSELFTEST-B-Y", "event_ticker": "KXSELFTEST-B", "side": "no"}]'::jsonb THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the payout link was not forced queued with the answer''s legs: %', v_row;
        END IF;
        SELECT count(*) INTO v_n FROM public.job_queue
         WHERE kind = 'kalshi_combo_link' AND (payload ->> 'link_id')::bigint = v_id;
        IF v_n <> 1 THEN RAISE EXCEPTION 'SELFTEST FAILED: % kalshi_combo_link jobs', v_n; END IF;

        -- ------------------------------------------------ 2. the board fills a missing event
        INSERT INTO public.kalshi_combo_links (payout_request_id, payout_ticket) VALUES (v_r1, 1) RETURNING id INTO v_id2;
        IF (SELECT legs -> 1 ->> 'event_ticker' FROM public.kalshi_combo_links WHERE id = v_id2) IS DISTINCT FROM v_be THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the board did not fill the event';
        END IF;

        -- ------------------------------------------------ 3. refusals
        v_n := 0;
        BEGIN  -- a leg on neither the answer nor the board
            INSERT INTO public.kalshi_combo_links (payout_request_id, payout_ticket) VALUES (v_r1, 2);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'kalshi_combo_links: a leg is no longer on the Kalshi board' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN  -- no such ticket in the answer
            INSERT INTO public.kalshi_combo_links (payout_request_id, payout_ticket) VALUES (v_r2, 1);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'kalshi_combo_links: not a payout ticket' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN  -- another owner's request
            INSERT INTO public.kalshi_combo_links (owner_id, payout_request_id, payout_ticket)
            VALUES (gen_random_uuid(), v_r2, 0);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'kalshi_combo_links: not a payout ticket' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN  -- no request at all
            INSERT INTO public.kalshi_combo_links (payout_request_id, payout_ticket) VALUES (-1, 0);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'kalshi_combo_links: not a payout ticket' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN  -- neither source
            INSERT INTO public.kalshi_combo_links (status) VALUES ('queued');
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'kalshi_combo_links: no ticket' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN  -- one open link per payout ticket
            INSERT INTO public.kalshi_combo_links (payout_request_id, payout_ticket) VALUES (v_r1, 0);
        EXCEPTION WHEN unique_violation THEN v_n := v_n + 1;
        END;
        BEGIN  -- a ticket index out of range
            INSERT INTO public.kalshi_combo_links (payout_request_id, payout_ticket) VALUES (v_r1, 3);
        EXCEPTION WHEN raise_exception OR check_violation THEN v_n := v_n + 1;
        END;
        IF v_n <> 7 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 7 payout refusals', v_n; END IF;

        -- ------------------------------------------------ 4. both sources; the parlay path unchanged
        INSERT INTO public.runs (agent_id, notes) VALUES (v_pa, 'db/106 self-test') RETURNING id INTO v_run;
        INSERT INTO public.commitments (agent_id, run_id, kind, thesis, payload, resolves_after, closes_at)
        VALUES (v_pa, v_run, 'event_contract', 'db/106 self-test', '{}'::jsonb, now() + interval '1 day',
                now() + interval '3 hours') RETURNING id INTO v_c;
        INSERT INTO public.runs (agent_id, notes) VALUES (v_ta, 'db/106 self-test') RETURNING id INTO v_trun;
        INSERT INTO public.commitments (agent_id, run_id, kind, thesis, payload, resolves_after)
        VALUES (v_ta, v_trun, 'event_contract', 'db/106 self-test', '{}'::jsonb, now() + interval '1 day')
        RETURNING id INTO v_cx;
        v_n := 0;
        BEGIN
            INSERT INTO public.kalshi_combo_links (commitment_id, payout_request_id, payout_ticket) VALUES (v_c, v_r2, 0);
        EXCEPTION WHEN check_violation THEN
            GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
            IF v_con = 'kalshi_combo_links_one_source' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN
            INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_cx);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'kalshi_combo_links: not a parlay ticket' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        IF v_n <> 2 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 2 (both sources, not a parlay)', v_n; END IF;
        INSERT INTO public.kalshi_combo_links (commitment_id, legs) VALUES (v_c, '[{"x": 1}]'::jsonb) RETURNING id INTO v_id2;
        SELECT is_test, legs, payout_request_id INTO v_row FROM public.kalshi_combo_links WHERE id = v_id2;
        IF NOT v_row.is_test OR v_row.legs IS NOT NULL OR v_row.payout_request_id IS NOT NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the parlay link: %', v_row;
        END IF;

        -- ------------------------------------------------ 5. frozen; settles once; a call records
        v_n := 0;
        BEGIN
            UPDATE public.kalshi_combo_links SET legs = '[{"market_ticker": "KXEVIL", "event_ticker": "KXEVIL", "side": "yes"}]'::jsonb,
                   status = 'failed', reason = 'x' WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        BEGIN
            UPDATE public.kalshi_combo_links SET payout_ticket = 1, status = 'failed', reason = 'x' WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        BEGIN
            UPDATE public.kalshi_combo_links SET payout_request_id = v_r2, status = 'failed', reason = 'x' WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        IF v_n <> 3 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 3 payout fields changed', v_n; END IF;
        INSERT INTO public.kalshi_signed_calls (link_id, method, path)
        VALUES (v_id, 'POST', '/trade-api/v2/multivariate_event_collections/KXMVETEST');
        UPDATE public.kalshi_combo_links
           SET status = 'answered', http_status = 200, collection_ticker = 'KXMVETEST',
               combo_event_ticker = 'KXMVETEST-S1', combo_market_ticker = 'KXMVETEST-S1-M1',
               url = 'https://kalshi.com/markets/kxmvetest/kxmvetest/kxmvetest-s1'
         WHERE id = v_id;
        IF (SELECT settled_at FROM public.kalshi_combo_links WHERE id = v_id) IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the payout link did not settle';
        END IF;

        -- ------------------------------------------------ 6. the prune deletes the request; the link stays
        -- payout_prune's own DELETE, on these two requests only (the real ones are not touched).
        DELETE FROM public.payout_requests WHERE id IN (v_r1, v_r2);
        IF EXISTS (SELECT 1 FROM public.payout_requests WHERE id IN (v_r1, v_r2)) THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the prune kept a request';
        END IF;
        IF (SELECT jsonb_array_length(legs) FROM public.kalshi_combo_links WHERE id = v_id) IS DISTINCT FROM 2 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the link did not outlive its request';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '106 self-test passed (rolled back)';
END
$$;
