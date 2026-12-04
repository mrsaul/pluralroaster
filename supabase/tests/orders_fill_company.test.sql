-- orders_fill_company (migration 20261204000000). Self-contained: it opens its own
-- transaction and rolls it back, so nothing it does (trigger switches, test orders) is kept.
-- Paste the migration body where marked, then run. Each check raises 'FAIL: …'.
BEGIN;

-- <migration body here>

ALTER TABLE public.orders DISABLE TRIGGER "notify-new-order";  -- no emails (rolled back)

DO $$
DECLARE v_user uuid; v_company uuid; v_other uuid; v_cid uuid; v_admin uuid;
BEGIN
  SELECT c.user_id INTO v_user FROM public.contacts c
  WHERE c.user_id IS NOT NULL AND c.company_id IS NOT NULL
    AND NOT public.has_role(c.user_id, 'admin'::public.app_role) LIMIT 1;
  SELECT c.company_id INTO v_company FROM public.contacts c
  WHERE c.user_id = v_user AND c.company_id IS NOT NULL
  ORDER BY c.is_primary DESC NULLS LAST, c.created_at ASC LIMIT 1;
  SELECT id INTO v_other FROM public.companies WHERE id <> v_company LIMIT 1;
  SELECT user_id INTO v_admin FROM public.user_roles WHERE role = 'admin' LIMIT 1;
  PERFORM set_config('t.user', v_user::text, true);
  PERFORM set_config('t.company', v_company::text, true);
  PERFORM set_config('t.other', v_other::text, true);
  PERFORM set_config('t.admin', v_admin::text, true);

  -- 1. No company given → the client's company.
  INSERT INTO public.orders (user_id, delivery_date) VALUES (v_user, current_date) RETURNING company_id INTO v_cid;
  IF v_cid IS DISTINCT FROM v_company THEN RAISE EXCEPTION 'FAIL: company not filled (got %)', v_cid; END IF;

  -- 2. No user → stays empty.
  INSERT INTO public.orders (user_id, delivery_date) VALUES (NULL, current_date) RETURNING company_id INTO v_cid;
  IF v_cid IS NOT NULL THEN RAISE EXCEPTION 'FAIL: company invented for an order without user'; END IF;
END $$;

-- 3. A client inserting with another company gets their own company.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('t.user'), 'role', 'authenticated')::text, true);
INSERT INTO public.orders (user_id, company_id, delivery_date)
VALUES (current_setting('t.user')::uuid, current_setting('t.other')::uuid, current_date);
RESET ROLE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.orders WHERE user_id = current_setting('t.user')::uuid
             AND company_id = current_setting('t.other')::uuid AND created_at >= now()) THEN
    RAISE EXCEPTION 'FAIL: a client attached an order to another company';
  END IF;
END $$;

-- 4. An admin's explicit company is kept.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('t.admin'), 'role', 'authenticated')::text, true);
INSERT INTO public.orders (user_id, company_id, delivery_date)
VALUES (current_setting('t.user')::uuid, current_setting('t.other')::uuid, current_date);
RESET ROLE;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE user_id = current_setting('t.user')::uuid
                 AND company_id = current_setting('t.other')::uuid AND created_at >= now()) THEN
    RAISE EXCEPTION 'FAIL: admin explicit company overwritten';
  END IF;
END $$;

SELECT 'ALL FILL COMPANY TESTS PASSED' AS result;
ROLLBACK;
