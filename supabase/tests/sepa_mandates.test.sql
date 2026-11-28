-- SEPA mandates (migration 20261128000000_sepa_mandates.sql).
-- Run right after the migration, same transaction, then roll back:
--   BEGIN; <migration>; <this file>; ROLLBACK;
-- Each check raises 'FAIL: ...'; the last statement returns 'ALL MANDATE TESTS PASSED'.
-- Reads existing companies/contacts/user_roles only to pick ids; writes only inside the transaction.

-- ── Fixtures: companies A (has a contact user) and B; an admin user ─────────
DO $$
DECLARE a uuid; b uuid; ua uuid; adm uuid;
BEGIN
  SELECT c.company_id, c.user_id INTO a, ua
  FROM public.contacts c WHERE c.user_id IS NOT NULL AND c.company_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = c.user_id)
  LIMIT 1;
  SELECT id INTO b FROM public.companies WHERE id <> a LIMIT 1;
  SELECT user_id INTO adm FROM public.user_roles WHERE role = 'admin'::public.app_role LIMIT 1;
  IF a IS NULL OR b IS NULL OR adm IS NULL THEN RAISE EXCEPTION 'FAIL: fixtures not found'; END IF;
  PERFORM set_config('t.a', a::text, true);
  PERFORM set_config('t.b', b::text, true);
  PERFORM set_config('t.ua', ua::text, true);
  PERFORM set_config('t.adm', adm::text, true);
  DELETE FROM public.company_mandates WHERE company_id IN (a, b);
  INSERT INTO public.company_mandates (company_id, state) VALUES (a, 'missing'), (b, 'pending');
  INSERT INTO public.mandate_sync_runs (ok, companies_checked) VALUES (true, 2);
END $$;

-- ── Client of A: sees only A, cannot write ──────────────────────────────────
SELECT set_config('request.jwt.claims',
  json_build_object('sub', current_setting('t.ua'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE n int; nb int; n_upd int; n_del int; ok boolean := false;
BEGIN
  SELECT count(*) INTO n FROM public.company_mandates;
  SELECT count(*) INTO nb FROM public.company_mandates WHERE company_id = current_setting('t.b')::uuid;
  IF n <> 1 OR nb <> 0 THEN RAISE EXCEPTION 'FAIL: client sees % rows (B: %)', n, nb; END IF;
  IF (SELECT company_id FROM public.company_mandates) <> current_setting('t.a')::uuid THEN
    RAISE EXCEPTION 'FAIL: client sees wrong row'; END IF;

  BEGIN
    INSERT INTO public.company_mandates (company_id, state)
    VALUES (current_setting('t.b')::uuid, 'signed') ON CONFLICT DO NOTHING;
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: client insert not blocked'; END IF;

  ok := false;
  BEGIN
    UPDATE public.company_mandates SET state = 'signed';
    GET DIAGNOSTICS n_upd = ROW_COUNT;
    ok := (n_upd = 0);
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: client update not blocked'; END IF;

  ok := false;
  BEGIN
    DELETE FROM public.company_mandates;
    GET DIAGNOSTICS n_del = ROW_COUNT;
    ok := (n_del = 0);
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: client delete not blocked'; END IF;

  SELECT count(*) INTO n FROM public.mandate_sync_runs;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: client sees sync runs'; END IF;

  ok := false;
  BEGIN
    PERFORM public.claim_mandate_link_request(current_setting('t.a')::uuid);
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: client can call claim RPC'; END IF;

  ok := false;
  BEGIN
    PERFORM public.mandate_cron_secret_ok('x');
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: client can call secret check'; END IF;
END $$;
RESET ROLE;

-- ── Admin: sees both rows and sync runs ─────────────────────────────────────
SELECT set_config('request.jwt.claims',
  json_build_object('sub', current_setting('t.adm'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.company_mandates
  WHERE company_id IN (current_setting('t.a')::uuid, current_setting('t.b')::uuid);
  IF n <> 2 THEN RAISE EXCEPTION 'FAIL: admin sees % of 2 test rows', n; END IF;
  SELECT count(*) INTO n FROM public.mandate_sync_runs;
  IF n < 1 THEN RAISE EXCEPTION 'FAIL: admin cannot see sync runs'; END IF;
END $$;
RESET ROLE;

-- ── Claim RPC (service role / postgres) ─────────────────────────────────────
DO $$
DECLARE a uuid := current_setting('t.a')::uuid; r boolean;
BEGIN
  r := public.claim_mandate_link_request(a);
  IF r IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: first claim should be true, got %', r; END IF;
  r := public.claim_mandate_link_request(a);
  IF r IS NOT FALSE THEN RAISE EXCEPTION 'FAIL: second claim should be false, got %', r; END IF;
  UPDATE public.company_mandates SET link_requested_at = now() - interval '25 hours' WHERE company_id = a;
  r := public.claim_mandate_link_request(a);
  IF r IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: claim after 25h should be true, got %', r; END IF;
  IF (SELECT state FROM public.company_mandates WHERE company_id = a) <> 'missing' THEN
    RAISE EXCEPTION 'FAIL: claim must not change existing state'; END IF;

  -- Missing row is inserted as unknown/unchecked
  DELETE FROM public.company_mandates WHERE company_id = a;
  r := public.claim_mandate_link_request(a);
  IF r IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: claim on missing row should be true'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_mandates
                 WHERE company_id = a AND state = 'unknown' AND reason = 'unchecked'
                   AND link_requested_at IS NOT NULL) THEN
    RAISE EXCEPTION 'FAIL: inserted row should be unknown/unchecked'; END IF;
END $$;

-- ── Secret check without Vault secret ───────────────────────────────────────
DO $$
BEGIN
  IF public.mandate_cron_secret_ok('nope') IS NOT FALSE THEN RAISE EXCEPTION 'FAIL: secret check'; END IF;
  IF public.mandate_cron_secret_ok(NULL) IS NOT FALSE THEN RAISE EXCEPTION 'FAIL: secret check null'; END IF;
  PERFORM public.mandate_run_sync();  -- no-op without secrets; must not raise
END $$;

SELECT 'ALL MANDATE TESTS PASSED' AS result;
