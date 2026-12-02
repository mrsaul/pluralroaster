-- Deleting an order with ONE request (src/services/orders.ts deleteOrderById).
--
-- Plain SQL, not pgTAP. Run inside a transaction and roll back:
--   BEGIN; <this file>; ROLLBACK;
-- Each check raises 'FAIL: …'; the last statement returns 'ALL ORDER DELETE TESTS PASSED'.
-- Stock restore on delete is covered by stock_at_bagging.test.sql; this file checks
-- what the foreign keys do to the order's other rows.

ALTER TABLE public.orders DISABLE TRIGGER "notify-new-order";  -- no emails

INSERT INTO public.products (id, name, sellsy_id, kind) VALUES
  ('d0e1e7e0-0000-4000-8000-0000000000a1', 'Test Delete A', 'test-order-delete-a', 'coffee');
UPDATE public.roasted_stock SET quantity_kg = 10
WHERE product_id = 'd0e1e7e0-0000-4000-8000-0000000000a1';

INSERT INTO public.orders (id, user_id, delivery_date, status)
VALUES ('d0e1e7e0-0000-4000-8000-000000000001', NULL, current_date, 'approved');
INSERT INTO public.order_items (order_id, product_id, product_name, quantity, kind) VALUES
  ('d0e1e7e0-0000-4000-8000-000000000001', 'd0e1e7e0-0000-4000-8000-0000000000a1', 'Test Delete A', 4, 'coffee');
INSERT INTO public.order_status_history (order_id, status)
VALUES ('d0e1e7e0-0000-4000-8000-000000000001', 'approved');

-- Bag it: the stock trigger deducts 4 kg and writes an order_packed history row.
UPDATE public.orders SET is_packed = true WHERE id = 'd0e1e7e0-0000-4000-8000-000000000001';

DO $$
DECLARE v numeric; n int;
BEGIN
  SELECT quantity_kg INTO v FROM public.roasted_stock WHERE product_id = 'd0e1e7e0-0000-4000-8000-0000000000a1';
  IF v IS DISTINCT FROM 6 THEN RAISE EXCEPTION 'FAIL: setup stock after bagging 6 got %', v; END IF;
  SELECT count(*) INTO n FROM public.roasted_stock_history WHERE order_id = 'd0e1e7e0-0000-4000-8000-000000000001';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: setup expected 1 stock history row, got %', n; END IF;
END $$;

-- The app's single request.
DELETE FROM public.orders WHERE id = 'd0e1e7e0-0000-4000-8000-000000000001';

DO $$
DECLARE v numeric; n int;
BEGIN
  SELECT count(*) INTO n FROM public.orders WHERE id = 'd0e1e7e0-0000-4000-8000-000000000001';
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: order still exists'; END IF;
  SELECT count(*) INTO n FROM public.order_items WHERE order_id = 'd0e1e7e0-0000-4000-8000-000000000001';
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: % order_items left', n; END IF;
  SELECT count(*) INTO n FROM public.order_status_history WHERE order_id = 'd0e1e7e0-0000-4000-8000-000000000001';
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: % order_status_history rows left', n; END IF;
  -- Stock history is kept with its order link cleared: the packed row and the restore row.
  SELECT count(*) INTO n FROM public.roasted_stock_history h
  JOIN public.roasted_stock s ON s.id = h.stock_id
  WHERE s.product_id = 'd0e1e7e0-0000-4000-8000-0000000000a1'
    AND h.change_type IN ('order_packed', 'order_unpacked') AND h.order_id IS NULL;
  IF n <> 2 THEN RAISE EXCEPTION 'FAIL: expected 2 stock history rows kept with order_id null, got %', n; END IF;
  SELECT quantity_kg INTO v FROM public.roasted_stock WHERE product_id = 'd0e1e7e0-0000-4000-8000-0000000000a1';
  IF v IS DISTINCT FROM 10 THEN RAISE EXCEPTION 'FAIL: stock restored once to 10, got %', v; END IF;
END $$;

SELECT 'ALL ORDER DELETE TESTS PASSED';
