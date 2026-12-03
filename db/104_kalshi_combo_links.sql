-- db/104_kalshi_combo_links.sql
--
-- Open a generated parlay on Kalshi, and mark it placed (owner, 2026-12-03;
-- docs/superpowers/specs/2026-12-03-kalshi-combo-link-design.md). Nothing here
-- bets, and nothing changes a commitment (CLAUDE.md §1, §2).
--
--   kalshi_combo_links   owner app table: one "Get Kalshi link" request per
--     tap, for a parlay ticket only. An insert is forced to a fresh `queued`
--     row and queues ONE job_queue row `kalshi_combo_link`; the worker settles
--     it once: answered (the combo's collection, tickers and kalshi.com URL),
--     refused or failed (with a reason). At most one queued or answered row per
--     ticket; at most 20 requests in any 10 minutes per owner (db/077's rule).
--     Never deleted.
--   kalshi_signed_calls  append-only, TRUNCATE-guarded: every request the
--     worker signs with the combo key, written and committed BEFORE it is
--     signed. Only POST /trade-api/v2/multivariate_event_collections/<T> is
--     accepted, and only for a queued link. A signed call not in this table
--     did not come from this system (§1's exception).
--   parlay_placements    append-only, TRUNCATE-guarded: the owner's "I placed
--     this on Kalshi" (placed = true, with the optional stake and payout if it
--     hits that Kalshi showed) and its undo (placed = false). The latest row per
--     ticket counts. mode 'live': real money, never blended with paper.
--     after_start is the database's: the mark came at or after the ticket's
--     first kickoff (commitments.closes_at), by the wall clock at the mark.
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

-- ===================================================================== 1. the tables
CREATE TABLE IF NOT EXISTS kalshi_combo_links (
    id                   BIGSERIAL    PRIMARY KEY,
    owner_id             UUID         NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE RESTRICT,
    commitment_id        BIGINT       NOT NULL REFERENCES commitments (id),
    status               TEXT         NOT NULL DEFAULT 'queued'
                                      CHECK (status IN ('queued', 'answered', 'refused', 'failed')),
    reason               TEXT         CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
    http_status          SMALLINT     CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
    error_code           TEXT         CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 100),
    collection_ticker    TEXT         CHECK (collection_ticker IS NULL OR collection_ticker ~ '^[A-Z0-9_-]+$'),
    combo_event_ticker   TEXT         CHECK (combo_event_ticker IS NULL OR length(combo_event_ticker) BETWEEN 1 AND 160),
    combo_market_ticker  TEXT         CHECK (combo_market_ticker IS NULL OR length(combo_market_ticker) BETWEEN 1 AND 200),
    url                  TEXT         CHECK (url IS NULL OR url ~ '^https://kalshi\.com/markets/[a-z0-9_-]+/[a-z0-9_-]+/[a-z0-9_-]+$'),
    is_test              BOOLEAN      NOT NULL DEFAULT false,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
    settled_at           TIMESTAMPTZ,
    CONSTRAINT kalshi_combo_links_settled CHECK ((status = 'queued') = (settled_at IS NULL)),
    CONSTRAINT kalshi_combo_links_answer CHECK (
        (status = 'answered') = (url IS NOT NULL AND collection_ticker IS NOT NULL
                                 AND combo_event_ticker IS NOT NULL AND combo_market_ticker IS NOT NULL)),
    CONSTRAINT kalshi_combo_links_reason CHECK ((status IN ('refused', 'failed')) = (reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS kalshi_combo_links_one_open
    ON kalshi_combo_links (commitment_id) WHERE status IN ('queued', 'answered');
CREATE INDEX IF NOT EXISTS kalshi_combo_links_owner ON kalshi_combo_links (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS kalshi_combo_links_commitment ON kalshi_combo_links (commitment_id, created_at DESC);
COMMENT ON TABLE public.kalshi_combo_links IS
    'The owner''s "Get Kalshi link" on a parlay ticket. Always inserted queued; the worker settles it once '
    '(answered with the combo''s tickers and kalshi.com URL, or refused/failed with a reason). One queued or '
    'answered row per ticket. Never deleted. db/104.';

CREATE TABLE IF NOT EXISTS kalshi_signed_calls (
    id          BIGSERIAL    PRIMARY KEY,
    link_id     BIGINT       NOT NULL REFERENCES kalshi_combo_links (id),
    method      TEXT         NOT NULL CHECK (method = 'POST'),
    path        TEXT         NOT NULL CHECK (path ~ '^/trade-api/v2/multivariate_event_collections/[A-Z0-9_-]+$'),
    is_test     BOOLEAN      NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kalshi_signed_calls_link ON kalshi_signed_calls (link_id);
COMMENT ON TABLE public.kalshi_signed_calls IS
    'Every request the worker signs with the combo key (CLAUDE.md §1''s one exception), recorded and committed '
    'before it is signed. Only combo creation, only for a queued link. Append-only. db/104.';

CREATE TABLE IF NOT EXISTS parlay_placements (
    id             BIGSERIAL       PRIMARY KEY,
    owner_id       UUID            NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE RESTRICT,
    commitment_id  BIGINT          NOT NULL REFERENCES commitments (id),
    placed         BOOLEAN         NOT NULL,
    stake          NUMERIC(10, 2)  CHECK (stake IS NULL OR (stake >= 0.01 AND stake <= 10000)),
    payout         NUMERIC(12, 2)  CHECK (payout IS NULL OR (payout > 0 AND payout <= 1000000)),
    mode           TEXT            NOT NULL DEFAULT 'live' CHECK (mode IN ('paper', 'live')),
    after_start    BOOLEAN         NOT NULL DEFAULT false,
    is_test        BOOLEAN         NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ     NOT NULL DEFAULT now(),
    CONSTRAINT parlay_placements_pays_more CHECK (stake IS NULL OR payout IS NULL OR payout > stake),
    CONSTRAINT parlay_placements_undo_bare CHECK (placed OR (stake IS NULL AND payout IS NULL))
);
CREATE INDEX IF NOT EXISTS parlay_placements_commitment ON parlay_placements (commitment_id, created_at DESC, id DESC);
COMMENT ON TABLE public.parlay_placements IS
    'The owner''s "I placed this on Kalshi" on a parlay ticket (placed, optional stake and payout if it hits, '
    'as Kalshi showed them) and its undo (placed = false). The latest row per ticket counts. mode live: real '
    'money. after_start set by the database. Append-only. db/104.';

-- ===================================================================== 2. a parlay ticket's facts
-- SECURITY DEFINER: the owner's session cannot see every ledger column it needs
-- here, and the guards below must not depend on RLS. Callable by no API role.
CREATE OR REPLACE FUNCTION public.parlay_ticket_facts(p_commitment bigint,
                                                      OUT is_parlay boolean, OUT is_test boolean, OUT closes_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT public.parlay_agent_ok(a.slug, a.is_test, true), a.is_test, c.closes_at
      FROM public.commitments c JOIN public.agents a ON a.id = c.agent_id
     WHERE c.id = p_commitment;
$$;

-- ===================================================================== 3. the link guard and the queue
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
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT * INTO v_f FROM public.parlay_ticket_facts(NEW.commitment_id);
        IF NOT coalesce(v_f.is_parlay, false) THEN
            RAISE EXCEPTION 'kalshi_combo_links: not a parlay ticket';
        END IF;
        NEW.is_test := v_f.is_test;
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

-- After an insert: ONE kalshi_combo_link job. Runs as the inserting role (the
-- owner's job_queue insert policy admits a fresh queued job, as db/094's).
CREATE OR REPLACE FUNCTION public.kalshi_combo_links_queue()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.job_queue (kind, payload) VALUES ('kalshi_combo_link', jsonb_build_object('link_id', NEW.id));
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS kalshi_combo_links_guard ON kalshi_combo_links;
CREATE TRIGGER kalshi_combo_links_guard
    BEFORE INSERT OR UPDATE ON kalshi_combo_links
    FOR EACH ROW EXECUTE FUNCTION public.kalshi_combo_links_guard();
DROP TRIGGER IF EXISTS kalshi_combo_links_queue ON kalshi_combo_links;
CREATE TRIGGER kalshi_combo_links_queue
    AFTER INSERT ON kalshi_combo_links
    FOR EACH ROW EXECUTE FUNCTION public.kalshi_combo_links_queue();
DROP TRIGGER IF EXISTS kalshi_combo_links_no_delete ON kalshi_combo_links;
CREATE TRIGGER kalshi_combo_links_no_delete
    BEFORE DELETE ON kalshi_combo_links
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS kalshi_combo_links_no_truncate ON kalshi_combo_links;
CREATE TRIGGER kalshi_combo_links_no_truncate
    BEFORE TRUNCATE ON kalshi_combo_links
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 4. the signed-call record
CREATE OR REPLACE FUNCTION public.kalshi_signed_calls_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_status text;
    v_test   boolean;
BEGIN
    SELECT l.status, l.is_test INTO v_status, v_test FROM public.kalshi_combo_links l WHERE l.id = NEW.link_id;
    IF v_status IS DISTINCT FROM 'queued' THEN
        RAISE EXCEPTION 'kalshi_signed_calls: link % is not queued (%)', NEW.link_id, coalesce(v_status, 'missing');
    END IF;
    NEW.is_test := v_test;
    NEW.created_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS kalshi_signed_calls_stamp ON kalshi_signed_calls;
CREATE TRIGGER kalshi_signed_calls_stamp
    BEFORE INSERT ON kalshi_signed_calls
    FOR EACH ROW EXECUTE FUNCTION public.kalshi_signed_calls_stamp();
DROP TRIGGER IF EXISTS kalshi_signed_calls_immutable ON kalshi_signed_calls;
CREATE TRIGGER kalshi_signed_calls_immutable
    BEFORE UPDATE OR DELETE ON kalshi_signed_calls
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS kalshi_signed_calls_no_truncate ON kalshi_signed_calls;
CREATE TRIGGER kalshi_signed_calls_no_truncate
    BEFORE TRUNCATE ON kalshi_signed_calls
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 5. the placement stamp
CREATE OR REPLACE FUNCTION public.parlay_placements_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_f record;
BEGIN
    SELECT * INTO v_f FROM public.parlay_ticket_facts(NEW.commitment_id);
    IF NOT coalesce(v_f.is_parlay, false) THEN
        RAISE EXCEPTION 'parlay_placements: not a parlay ticket';
    END IF;
    NEW.is_test := v_f.is_test;
    NEW.created_at := now();
    -- The wall clock at the mark, not the transaction's start.
    NEW.after_start := v_f.closes_at IS NOT NULL AND clock_timestamp() >= v_f.closes_at;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS parlay_placements_stamp ON parlay_placements;
CREATE TRIGGER parlay_placements_stamp
    BEFORE INSERT ON parlay_placements
    FOR EACH ROW EXECUTE FUNCTION public.parlay_placements_stamp();
DROP TRIGGER IF EXISTS parlay_placements_immutable ON parlay_placements;
CREATE TRIGGER parlay_placements_immutable
    BEFORE UPDATE OR DELETE ON parlay_placements
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS parlay_placements_no_truncate ON parlay_placements;
CREATE TRIGGER parlay_placements_no_truncate
    BEFORE TRUNCATE ON parlay_placements
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 6. access
ALTER TABLE kalshi_combo_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE kalshi_signed_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE parlay_placements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON kalshi_combo_links, kalshi_signed_calls, parlay_placements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE kalshi_combo_links_id_seq, kalshi_signed_calls_id_seq, parlay_placements_id_seq
    FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON kalshi_combo_links, parlay_placements TO authenticated;
GRANT USAGE ON SEQUENCE kalshi_combo_links_id_seq, parlay_placements_id_seq TO authenticated;
GRANT SELECT ON kalshi_signed_calls TO authenticated;
GRANT SELECT ON kalshi_combo_links, kalshi_signed_calls, parlay_placements TO valemont_readonly;
REVOKE ALL ON FUNCTION public.parlay_ticket_facts(bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kalshi_combo_links_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kalshi_combo_links_queue() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.kalshi_signed_calls_stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.parlay_placements_stamp() FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS kalshi_combo_links_owner_read ON kalshi_combo_links;
CREATE POLICY kalshi_combo_links_owner_read ON kalshi_combo_links FOR SELECT TO authenticated
    USING ((SELECT public.is_owner()) AND owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS kalshi_combo_links_owner_insert ON kalshi_combo_links;
CREATE POLICY kalshi_combo_links_owner_insert ON kalshi_combo_links FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_owner()) AND owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS kalshi_signed_calls_owner_read ON kalshi_signed_calls;
CREATE POLICY kalshi_signed_calls_owner_read ON kalshi_signed_calls FOR SELECT TO authenticated
    USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS parlay_placements_owner_read ON parlay_placements;
CREATE POLICY parlay_placements_owner_read ON parlay_placements FOR SELECT TO authenticated
    USING ((SELECT public.is_owner()) AND owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS parlay_placements_owner_insert ON parlay_placements;
CREATE POLICY parlay_placements_owner_insert ON parlay_placements FOR INSERT TO authenticated
    WITH CHECK ((SELECT public.is_owner()) AND owner_id = (SELECT auth.uid()));

INSERT INTO migration_log (name) VALUES ('104_kalshi_combo_links')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== 7. self-test
-- Run on paste, rolled back ('selftest-rollback'). The owner's session is
-- simulated as in db/094 (request.jwt.claims); the worker's writes run as the
-- paste's role. Fixtures: a run and two commitments of the test parlay agent
-- (_e2e_parlays, db/091), one starting in 3 h and one started 1 h ago; one of
-- the plain test agent (_test, db/006), which is not a parlay.
DO $$
DECLARE
    v_owner  uuid := (SELECT owner_id FROM public.app_settings LIMIT 1);
    v_pa     smallint := (SELECT id FROM public.agents WHERE slug = '_e2e_parlays');
    v_ta     smallint := (SELECT id FROM public.agents WHERE slug = '_test');
    v_run    bigint;
    v_trun   bigint;
    v_c      bigint;
    v_cs     bigint;
    v_cx     bigint;
    v_id     bigint;
    v_id2    bigint;
    v_n      int;
    v_row    record;
BEGIN
    BEGIN
        IF v_owner IS NULL OR v_pa IS NULL OR v_ta IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: fixtures missing (owner %, _e2e_parlays %, _test %)', v_owner, v_pa, v_ta;
        END IF;
        INSERT INTO public.runs (agent_id, notes) VALUES (v_pa, 'db/104 self-test') RETURNING id INTO v_run;
        INSERT INTO public.runs (agent_id, notes) VALUES (v_ta, 'db/104 self-test') RETURNING id INTO v_trun;
        INSERT INTO public.commitments (agent_id, run_id, kind, thesis, payload, resolves_after, closes_at)
        VALUES (v_pa, v_run, 'event_contract', 'db/104 self-test', '{}'::jsonb, now() + interval '1 day',
                now() + interval '3 hours') RETURNING id INTO v_c;
        -- Its first kickoff is 1 ms after the commit; section 6 sleeps past it.
        INSERT INTO public.commitments (agent_id, run_id, kind, thesis, payload, resolves_after, closes_at)
        VALUES (v_pa, v_run, 'event_contract', 'db/104 self-test', '{}'::jsonb, now() + interval '1 day',
                now() + interval '1 millisecond')
        RETURNING id INTO v_cs;
        INSERT INTO public.commitments (agent_id, run_id, kind, thesis, payload, resolves_after)
        VALUES (v_ta, v_trun, 'event_contract', 'db/104 self-test', '{}'::jsonb, now() + interval '1 day')
        RETURNING id INTO v_cx;

        PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
        PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);

        -- ------------------------------------------------ 1. a link insert is forced queued, test from the agent, one job
        INSERT INTO public.kalshi_combo_links (commitment_id, status, url, is_test, created_at)
        VALUES (v_c, 'answered', 'https://kalshi.com/markets/a/a/a', false, now() - interval '9 days')
        RETURNING id INTO v_id;
        SELECT status, url, is_test, settled_at, created_at > now() - interval '1 minute' AS fresh, owner_id
          INTO v_row FROM public.kalshi_combo_links WHERE id = v_id;
        IF v_row.status <> 'queued' OR v_row.url IS NOT NULL OR NOT v_row.is_test OR v_row.settled_at IS NOT NULL
           OR NOT v_row.fresh OR v_row.owner_id IS DISTINCT FROM v_owner THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the link insert was not forced fresh, queued and test: %', v_row;
        END IF;
        SELECT count(*) INTO v_n FROM public.job_queue
         WHERE kind = 'kalshi_combo_link' AND (payload ->> 'link_id')::bigint = v_id;
        IF v_n <> 1 THEN RAISE EXCEPTION 'SELFTEST FAILED: % kalshi_combo_link jobs', v_n; END IF;

        -- ------------------------------------------------ 2. not a parlay; one open row per ticket
        v_n := 0;
        BEGIN
            INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_cx);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'kalshi_combo_links: not a parlay ticket' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN
            INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_c);
        EXCEPTION WHEN unique_violation THEN v_n := v_n + 1;
        END;
        IF v_n <> 2 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 2 link inserts refused', v_n; END IF;

        -- ------------------------------------------------ 3. the signed-call record
        INSERT INTO public.kalshi_signed_calls (link_id, method, path)
        VALUES (v_id, 'POST', '/trade-api/v2/multivariate_event_collections/KXMVETEST');
        IF (SELECT is_test FROM public.kalshi_signed_calls WHERE link_id = v_id) IS NOT TRUE THEN
            RAISE EXCEPTION 'SELFTEST FAILED: the call did not take the link''s is_test';
        END IF;
        v_n := 0;
        BEGIN
            INSERT INTO public.kalshi_signed_calls (link_id, method, path)
            VALUES (v_id, 'GET', '/trade-api/v2/multivariate_event_collections/KXMVETEST');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            INSERT INTO public.kalshi_signed_calls (link_id, method, path)
            VALUES (v_id, 'POST', '/trade-api/v2/portfolio/orders');
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            UPDATE public.kalshi_signed_calls SET path = path WHERE link_id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        BEGIN
            DELETE FROM public.kalshi_signed_calls WHERE link_id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        BEGIN
            TRUNCATE public.kalshi_signed_calls;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        IF v_n <> 5 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 5 bad calls refused', v_n; END IF;

        -- ------------------------------------------------ 4. settle once, with its shape
        v_n := 0;
        BEGIN
            UPDATE public.kalshi_combo_links SET status = 'answered' WHERE id = v_id;
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            UPDATE public.kalshi_combo_links SET status = 'refused' WHERE id = v_id;
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            UPDATE public.kalshi_combo_links SET commitment_id = v_cs, status = 'failed', reason = 'x' WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        IF v_n <> 3 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 3 bad settles refused', v_n; END IF;
        UPDATE public.kalshi_combo_links
           SET status = 'answered', http_status = 200, collection_ticker = 'KXMVETEST',
               combo_event_ticker = 'KXMVETEST-S1', combo_market_ticker = 'KXMVETEST-S1-M1',
               url = 'https://kalshi.com/markets/kxmvetest/kxmvetest/kxmvetest-s1'
         WHERE id = v_id;
        IF (SELECT settled_at FROM public.kalshi_combo_links WHERE id = v_id) IS NULL THEN
            RAISE EXCEPTION 'SELFTEST FAILED: answered without settled_at';
        END IF;
        v_n := 0;
        BEGIN
            UPDATE public.kalshi_combo_links SET status = 'failed', reason = 'late' WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        BEGIN
            INSERT INTO public.kalshi_signed_calls (link_id, method, path)
            VALUES (v_id, 'POST', '/trade-api/v2/multivariate_event_collections/KXMVETEST');
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        BEGIN
            DELETE FROM public.kalshi_combo_links WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        IF v_n <> 3 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 3 (re-settle, call after settle, delete)', v_n; END IF;

        -- A refused row frees the ticket for a new tap.
        INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_cs) RETURNING id INTO v_id2;
        UPDATE public.kalshi_combo_links SET status = 'refused', reason = 'test ticket: Kalshi is not called'
         WHERE id = v_id2;
        INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_cs) RETURNING id INTO v_id2;
        UPDATE public.kalshi_combo_links SET status = 'failed', reason = 'x' WHERE id = v_id2;

        -- ------------------------------------------------ 5. the rate limit: the 21st in 10 minutes is refused
        SELECT count(*) INTO v_n FROM public.kalshi_combo_links
         WHERE owner_id = v_owner AND created_at > now() - interval '10 minutes';
        FOR i IN 1 .. greatest(20 - v_n, 0) LOOP
            INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_cs) RETURNING id INTO v_id2;
            UPDATE public.kalshi_combo_links SET status = 'failed', reason = 'x' WHERE id = v_id2;
        END LOOP;
        v_n := 0;
        BEGIN
            INSERT INTO public.kalshi_combo_links (commitment_id) VALUES (v_cs);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'kalshi_combo_links: at most 20 in 10 minutes%' THEN v_n := 1; ELSE RAISE; END IF;
        END;
        IF v_n <> 1 THEN RAISE EXCEPTION 'SELFTEST FAILED: the 21st link request was not refused'; END IF;

        -- ------------------------------------------------ 6. placements
        INSERT INTO public.parlay_placements (commitment_id, placed, stake, payout, after_start, is_test, mode)
        VALUES (v_c, true, 5, 40, true, false, DEFAULT) RETURNING id INTO v_id;
        SELECT mode, after_start, is_test, owner_id INTO v_row FROM public.parlay_placements WHERE id = v_id;
        IF v_row.mode <> 'live' OR v_row.after_start OR NOT v_row.is_test OR v_row.owner_id IS DISTINCT FROM v_owner THEN
            RAISE EXCEPTION 'SELFTEST FAILED: placement stamp: %', v_row;
        END IF;
        PERFORM pg_sleep(0.01);
        INSERT INTO public.parlay_placements (commitment_id, placed, after_start) VALUES (v_cs, true, false)
        RETURNING id INTO v_id2;
        IF (SELECT after_start FROM public.parlay_placements WHERE id = v_id2) IS NOT TRUE THEN
            RAISE EXCEPTION 'SELFTEST FAILED: a mark at the first kickoff is not after_start';
        END IF;
        v_n := 0;
        BEGIN
            INSERT INTO public.parlay_placements (commitment_id, placed, stake, payout) VALUES (v_c, true, 0, 40);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            INSERT INTO public.parlay_placements (commitment_id, placed, stake) VALUES (v_c, true, 10000.01);
        EXCEPTION WHEN check_violation OR numeric_value_out_of_range THEN v_n := v_n + 1;
        END;
        BEGIN
            INSERT INTO public.parlay_placements (commitment_id, placed, stake, payout) VALUES (v_c, true, 5, 5);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            INSERT INTO public.parlay_placements (commitment_id, placed, stake) VALUES (v_c, false, 5);
        EXCEPTION WHEN check_violation THEN v_n := v_n + 1;
        END;
        BEGIN
            INSERT INTO public.parlay_placements (commitment_id, placed) VALUES (v_cx, true);
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM = 'parlay_placements: not a parlay ticket' THEN v_n := v_n + 1; ELSE RAISE; END IF;
        END;
        BEGIN
            UPDATE public.parlay_placements SET stake = 6 WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        BEGIN
            DELETE FROM public.parlay_placements WHERE id = v_id;
        EXCEPTION WHEN raise_exception THEN v_n := v_n + 1;
        END;
        IF v_n <> 7 THEN RAISE EXCEPTION 'SELFTEST FAILED: % of 7 bad placements refused', v_n; END IF;
        INSERT INTO public.parlay_placements (commitment_id, placed) VALUES (v_c, false);
        INSERT INTO public.parlay_placements (commitment_id, placed) VALUES (v_c, true);

        -- ------------------------------------------------ 7. access
        IF has_table_privilege('anon', 'public.kalshi_combo_links', 'SELECT')
           OR has_table_privilege('anon', 'public.kalshi_signed_calls', 'SELECT')
           OR has_table_privilege('anon', 'public.parlay_placements', 'SELECT')
           OR has_table_privilege('authenticated', 'public.kalshi_combo_links', 'UPDATE')
           OR has_table_privilege('authenticated', 'public.kalshi_combo_links', 'DELETE')
           OR has_table_privilege('authenticated', 'public.kalshi_signed_calls', 'INSERT')
           OR has_table_privilege('authenticated', 'public.parlay_placements', 'UPDATE')
           OR NOT has_table_privilege('authenticated', 'public.kalshi_combo_links', 'INSERT')
           OR NOT has_table_privilege('authenticated', 'public.parlay_placements', 'INSERT')
           OR NOT has_table_privilege('valemont_readonly', 'public.kalshi_signed_calls', 'SELECT')
           OR NOT has_table_privilege('valemont_readonly', 'public.parlay_placements', 'SELECT')
           OR NOT has_table_privilege('valemont_readonly', 'public.kalshi_combo_links', 'SELECT')
           OR has_function_privilege('authenticated', 'public.parlay_ticket_facts(bigint)', 'EXECUTE') THEN
            RAISE EXCEPTION 'SELFTEST FAILED: grants';
        END IF;

        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN
            RAISE;
        END IF;
    END;
    RAISE NOTICE '104 self-test passed (rolled back)';
END
$$;
