-- orders_fill_company (migration 20261204000000). Run inside BEGIN … ROLLBACK, after the
-- migration's function and trigger. Each check raises 'FAIL: …'.

ALTER TABLE public.orders DISABLE TRIGGER "notify-new-order";  -- no emails

DO $$
DECLARE v_user uuid; v_company uuid; v_other uuid; v_id uuid; v_cid uuid;
BEGIN
  SELECT c.user_id, c.company_id INTO v_user, v_company
  FROM public.contacts c WHERE c.user_id IS NOT NULL AND c.company_id IS NOT NULL LIMIT 1;
  SELECT id INTO v_other FROM public.companies WHERE id <> v_company LIMIT 1;

  -- 1. A client order without company gets the client's company.
  INSERT INTO public.orders (user_id, delivery_date) VALUES (v_user, current_date) RETURNING id, company_id INTO v_id, v_cid;
  IF v_cid IS DISTINCT FROM v_company THEN RAISE EXCEPTION 'FAIL: company not filled (got %)', v_cid; END IF;

  -- 2. An explicit company is kept.
  INSERT INTO public.orders (user_id, company_id, delivery_date) VALUES (v_user, v_other, current_date) RETURNING company_id INTO v_cid;
  IF v_cid IS DISTINCT FROM v_other THEN RAISE EXCEPTION 'FAIL: explicit company overwritten'; END IF;

  -- 3. No user → stays empty.
  INSERT INTO public.orders (user_id, delivery_date) VALUES (NULL, current_date) RETURNING company_id INTO v_cid;
  IF v_cid IS NOT NULL THEN RAISE EXCEPTION 'FAIL: company invented for an order without user'; END IF;
END $$;

SELECT 'ALL FILL COMPANY TESTS PASSED';
