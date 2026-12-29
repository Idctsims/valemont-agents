-- db/113_my_bet_alerts.sql
--
-- Cash-out alerts (owner-approved, 2026-12-28; mock apps/web/design-mocks/alerts-mock.html,
-- design docs/superpowers/specs/2026-12-28-early-payout-alerts-design.md). A push when an
-- open bet is worth several times what was put in, or Kalshi has a good price posted.
-- The owner sells by hand: nothing here bets, sells or reads the account key.
--
--   my_bet_alerts           one row per alert: append-only, TRUNCATE-guarded. step is the
--     multiple passed ('worth' only), once per bet. notification_id NULL: marked as
--     passed when this went live, never pushed. worth is ours; offer is Kalshi's.
--   my_bet_alert_settings   the first multiple: 0 (off), 2, 3 or 5. One real row, one
--     test row. The owner may change first_step and nothing else.
--
-- The worker writes the alerts (consensus/bet_alerts.py, from the bets_live job).
--
-- Paste-by-hand: no BEGIN/COMMIT; the self-test at the end rolls itself back.

-- ===================================================================== 1. the tables
CREATE TABLE IF NOT EXISTS my_bet_alerts (
    id               BIGSERIAL    PRIMARY KEY,
    at               TIMESTAMPTZ  NOT NULL DEFAULT now(),
    ticker           TEXT         NOT NULL CHECK (length(ticker) BETWEEN 1 AND 200),
    kind             TEXT         NOT NULL CHECK (kind IN ('worth', 'offer')),
    step             NUMERIC      CHECK (step >= 2),
    chance           NUMERIC      NOT NULL CHECK (chance > 0 AND chance < 1),
    worth            NUMERIC      NOT NULL CHECK (worth >= 0),
    offer            NUMERIC      CHECK (offer > 0),
    staked           NUMERIC      NOT NULL CHECK (staked > 0),
    notification_id  BIGINT,
    is_test          BOOLEAN      NOT NULL DEFAULT false,
    CONSTRAINT my_bet_alerts_test CHECK (is_test = (ticker LIKE 'E2E-%')),
    CONSTRAINT my_bet_alerts_shape CHECK (CASE kind WHEN 'worth' THEN step IS NOT NULL ELSE step IS NULL AND offer IS NOT NULL END)
);
CREATE UNIQUE INDEX IF NOT EXISTS my_bet_alerts_once ON my_bet_alerts (ticker, step) WHERE kind = 'worth';
CREATE INDEX IF NOT EXISTS my_bet_alerts_bet ON my_bet_alerts (ticker);
CREATE INDEX IF NOT EXISTS my_bet_alerts_at ON my_bet_alerts (at);
COMMENT ON TABLE public.my_bet_alerts IS
    'Each cash-out alert, with what the bet was worth (ours) and what Kalshi offered at that moment. '
    'notification_id NULL: already past when alerts went live, so marked and not pushed. db/113.';

CREATE TABLE IF NOT EXISTS my_bet_alert_settings (
    is_test     BOOLEAN   PRIMARY KEY,
    first_step  SMALLINT  NOT NULL DEFAULT 3 CHECK (first_step IN (0, 2, 3, 5))
);
COMMENT ON TABLE public.my_bet_alert_settings IS
    'The multiple of what was put in at which a bet first alerts; 0 is off. The next two double it. db/113.';
INSERT INTO my_bet_alert_settings (is_test) VALUES (false), (true) ON CONFLICT (is_test) DO NOTHING;

DROP TRIGGER IF EXISTS my_bet_alerts_immutable ON my_bet_alerts;
CREATE TRIGGER my_bet_alerts_immutable BEFORE UPDATE OR DELETE ON my_bet_alerts
    FOR EACH ROW EXECUTE FUNCTION public.reject_mutation();
DROP TRIGGER IF EXISTS my_bet_alerts_no_truncate ON my_bet_alerts;
CREATE TRIGGER my_bet_alerts_no_truncate BEFORE TRUNCATE ON my_bet_alerts
    FOR EACH STATEMENT EXECUTE FUNCTION public.reject_truncate();

-- ===================================================================== 2. access
ALTER TABLE my_bet_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE my_bet_alert_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON my_bet_alerts, my_bet_alert_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE my_bet_alerts_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON my_bet_alerts, my_bet_alert_settings TO authenticated, valemont_readonly;
GRANT UPDATE (first_step) ON my_bet_alert_settings TO authenticated;
DROP POLICY IF EXISTS my_bet_alerts_owner_read ON my_bet_alerts;
CREATE POLICY my_bet_alerts_owner_read ON my_bet_alerts FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS my_bet_alert_settings_owner_read ON my_bet_alert_settings;
CREATE POLICY my_bet_alert_settings_owner_read ON my_bet_alert_settings FOR SELECT TO authenticated USING ((SELECT public.is_owner()));
DROP POLICY IF EXISTS my_bet_alert_settings_owner_change ON my_bet_alert_settings;
CREATE POLICY my_bet_alert_settings_owner_change ON my_bet_alert_settings FOR UPDATE TO authenticated
    USING ((SELECT public.is_owner())) WITH CHECK ((SELECT public.is_owner()));

-- ===================================================================== 3. bets already past a step
-- Marked, so the first run doesn't push old news. Once only: not again on a re-paste.
INSERT INTO my_bet_alerts (ticker, kind, step, chance, worth, offer, staked)
SELECT n.ticker, k.kind, CASE k.kind WHEN 'worth' THEN floor(n.worth / b.at_risk) END, n.chance, n.worth, nullif(n.pays, 0), b.at_risk
  FROM public.my_bet_now n JOIN public.my_bets b ON b.ticker = n.ticker
  CROSS JOIN (VALUES ('worth'), ('offer')) k (kind)
 WHERE b.status = 'open' AND NOT b.is_test AND b.at_risk > 0 AND n.chance > 0 AND n.chance < 1
   AND CASE k.kind WHEN 'worth' THEN n.worth >= 2 * b.at_risk ELSE n.pays >= 2 * b.at_risk END
   AND NOT EXISTS (SELECT 1 FROM public.migration_log WHERE name = '113_my_bet_alerts')
ON CONFLICT DO NOTHING;

INSERT INTO migration_log (name) VALUES ('113_my_bet_alerts')
ON CONFLICT (name) DO NOTHING;

-- ===================================================================== 4. self-test
-- Run on paste, rolled back ('selftest-rollback').
DO $$
DECLARE
    v_t text;
BEGIN
    BEGIN
        INSERT INTO public.my_bet_alerts (ticker, kind, step, chance, worth, offer, staked, notification_id, is_test) VALUES
            ('E2E-AL', 'worth', 3, .2, 3, NULL, 1, 1, true),
            ('E2E-AL', 'worth', 6, .4, 6, 5, 1, 2, true),
            ('E2E-AL', 'offer', NULL, .4, 6, 5, 1, 2, true),
            ('E2E-AL', 'offer', NULL, .6, 9, 8, 1, 3, true),
            ('E2E-AL2', 'worth', 3, .2, 3, NULL, 1, NULL, true);

        -- ------------------------------------------------ 1. an alert is never changed
        FOREACH v_t IN ARRAY ARRAY['UPDATE public.my_bet_alerts SET worth = 1', 'DELETE FROM public.my_bet_alerts',
                                   'TRUNCATE public.my_bet_alerts'] LOOP
            BEGIN
                EXECUTE v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: accepted: %', v_t;
            EXCEPTION WHEN raise_exception THEN
                IF SQLERRM LIKE 'SELFTEST FAILED%' THEN RAISE; END IF;
            END;
        END LOOP;

        -- ------------------------------------------------ 2. the rules
        FOREACH v_t IN ARRAY ARRAY[
            '(''E2E-Q'', ''worth'', NULL, .2, 3, NULL, 1, true)', '(''E2E-Q'', ''worth'', 1, .2, 3, NULL, 1, true)',
            '(''E2E-Q'', ''offer'', NULL, .2, 3, NULL, 1, true)', '(''E2E-Q'', ''offer'', 3, .2, 3, 2, 1, true)',
            '(''E2E-Q'', ''offer'', NULL, .2, 3, 0, 1, true)',
            '(''E2E-Q'', ''other'', NULL, .2, 3, 2, 1, true)', '(''E2E-Q'', ''worth'', 3, 1, 3, NULL, 1, true)',
            '(''E2E-Q'', ''worth'', 3, 0, 3, NULL, 1, true)', '(''E2E-Q'', ''worth'', 3, .2, -1, NULL, 1, true)',
            '(''E2E-Q'', ''worth'', 3, .2, 3, NULL, 0, true)', '(''E2E-Q'', ''worth'', 3, .2, 3, NULL, 1, false)'] LOOP
            BEGIN
                EXECUTE 'INSERT INTO public.my_bet_alerts (ticker, kind, step, chance, worth, offer, staked, is_test) VALUES ' || v_t;
                RAISE EXCEPTION 'SELFTEST FAILED: accepted %', v_t;
            EXCEPTION WHEN check_violation THEN NULL;
            END;
        END LOOP;
        BEGIN
            INSERT INTO public.my_bet_alerts (ticker, kind, step, chance, worth, staked, is_test) VALUES ('E2E-AL', 'worth', 3, .3, 4, 1, true);
            RAISE EXCEPTION 'SELFTEST FAILED: a step alerted twice';
        EXCEPTION WHEN unique_violation THEN NULL;
        END;
        BEGIN
            UPDATE public.my_bet_alert_settings SET first_step = 4 WHERE is_test;
            RAISE EXCEPTION 'SELFTEST FAILED: accepted a step of 4';
        EXCEPTION WHEN check_violation THEN NULL;
        END;

        -- ------------------------------------------------ 3. who can do what
        IF (SELECT count(*) FROM public.my_bet_alert_settings) <> 2
           OR NOT has_column_privilege('authenticated', 'public.my_bet_alert_settings', 'first_step', 'UPDATE')
           OR has_column_privilege('authenticated', 'public.my_bet_alert_settings', 'is_test', 'UPDATE')
           OR has_table_privilege('authenticated', 'public.my_bet_alert_settings', 'INSERT, DELETE, TRUNCATE')
           OR has_table_privilege('authenticated', 'public.my_bet_alerts', 'INSERT, UPDATE, DELETE, TRUNCATE')
           OR has_table_privilege('anon', 'public.my_bet_alerts', 'SELECT')
           OR has_table_privilege('anon', 'public.my_bet_alert_settings', 'SELECT')
           OR EXISTS (SELECT 1 FROM pg_class WHERE oid IN ('public.my_bet_alerts'::regclass, 'public.my_bet_alert_settings'::regclass)
                       AND NOT relrowsecurity)
           OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('my_bet_alerts', 'my_bet_alert_settings')
                AND roles = '{authenticated}' AND qual LIKE '%is_owner()%') <> 3 THEN
            RAISE EXCEPTION 'SELFTEST FAILED: access';
        END IF;
        RAISE EXCEPTION 'selftest-rollback';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'selftest-rollback' THEN RAISE; END IF;
    END;
    RAISE NOTICE '113 self-test passed (rolled back)';
END;
$$;
