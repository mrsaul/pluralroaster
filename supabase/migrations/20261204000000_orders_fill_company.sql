-- Client orders (create_order_with_items) were saved without company_id, so features that
-- find the client through orders.company_id (mandate alert in the new-order email, mandate
-- badges, free delivery) saw nothing. Fill it from the ordering user's contact, on every
-- insert that leaves it empty, and once for existing orders.

CREATE OR REPLACE FUNCTION public.orders_fill_company()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.company_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT c.company_id INTO NEW.company_id
    FROM public.contacts c
    WHERE c.user_id = NEW.user_id AND c.company_id IS NOT NULL
    ORDER BY c.is_primary DESC NULLS LAST, c.created_at ASC
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.orders_fill_company() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_fill_company ON public.orders;
CREATE TRIGGER orders_fill_company
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_fill_company();

-- Backfill without touching updated_at (only the missing link is added).
ALTER TABLE public.orders DISABLE TRIGGER update_orders_updated_at;

UPDATE public.orders o
SET company_id = (
  SELECT c.company_id
  FROM public.contacts c
  WHERE c.user_id = o.user_id AND c.company_id IS NOT NULL
  ORDER BY c.is_primary DESC NULLS LAST, c.created_at ASC
  LIMIT 1
)
WHERE o.company_id IS NULL AND o.user_id IS NOT NULL;

ALTER TABLE public.orders ENABLE TRIGGER update_orders_updated_at;
