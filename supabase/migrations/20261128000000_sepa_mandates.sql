-- SEPA mandate alert: per-company mandate state mirrored from Sellsy, sync run log,
-- link-request claim (1 per company per 24 h) and cron plumbing.
--
-- Setup (not in this migration, per environment): store two Vault secrets
--   select vault.create_secret('https://<project>.supabase.co/functions/v1/<mandate-fn>', 'mandate_sync_url');
--   select vault.create_secret('<a long random string>', 'mandate_cron_secret');
-- The function checks only the Vault secret mandate_cron_secret (via mandate_cron_secret_ok); there is no
-- function-level secret to set.
-- Until both exist, mandate_run_sync() is a no-op.

CREATE EXTENSION IF NOT EXISTS pg_net;

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS mandate_exempt boolean NOT NULL DEFAULT false;

CREATE TABLE public.company_mandates (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('signed', 'pending', 'missing', 'unknown')),
  reason text NULL CHECK (reason IN ('unlinked', 'unchecked')),
  sellsy_status text,
  sellsy_mandate_id text,
  checked_at timestamptz,
  last_error text,
  link_requested_at timestamptz,
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.company_mandates ENABLE ROW LEVEL SECURITY;
-- Reads only; writes go through the service role (edge functions) or the RPC below.
REVOKE ALL ON public.company_mandates FROM anon, authenticated;
GRANT SELECT ON public.company_mandates TO authenticated;

CREATE POLICY "Admins and own company contacts can read mandates"
  ON public.company_mandates FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::public.app_role)
    OR company_id IN (SELECT c.company_id FROM public.contacts c WHERE c.user_id = auth.uid())
  );

CREATE TABLE public.mandate_sync_runs (
  id bigserial PRIMARY KEY,
  started_at timestamptz DEFAULT now(),
  finished_at timestamptz,
  ok boolean,
  companies_checked int,
  error text
);

ALTER TABLE public.mandate_sync_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mandate_sync_runs FROM anon, authenticated;
GRANT SELECT ON public.mandate_sync_runs TO authenticated;

CREATE POLICY "Admins can read mandate sync runs"
  ON public.mandate_sync_runs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));

-- Atomically claims the right to send a signing link: true at most once per 24 h.
CREATE FUNCTION public.claim_mandate_link_request(p_company_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claimed uuid;
BEGIN
  INSERT INTO public.company_mandates AS m (company_id, state, reason, link_requested_at)
  VALUES (p_company_id, 'unknown', 'unchecked', now())
  ON CONFLICT (company_id) DO UPDATE
    SET link_requested_at = now()
    WHERE m.link_requested_at IS NULL
       OR m.link_requested_at < now() - interval '24 hours'
  RETURNING m.company_id INTO v_claimed;

  RETURN v_claimed IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_mandate_link_request(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mandate_link_request(uuid) TO service_role;

CREATE FUNCTION public.mandate_cron_secret_ok(p_secret text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_secret text;
BEGIN
  IF p_secret IS NULL OR p_secret = '' OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN false;
  END IF;

  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
    INTO v_secret USING 'mandate_cron_secret';

  RETURN v_secret IS NOT NULL AND v_secret <> '' AND v_secret = p_secret;
END;
$$;

REVOKE ALL ON FUNCTION public.mandate_cron_secret_ok(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mandate_cron_secret_ok(text) TO service_role;

CREATE FUNCTION public.mandate_run_sync()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN;
  END IF;

  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
    INTO v_url USING 'mandate_sync_url';
  EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
    INTO v_secret USING 'mandate_cron_secret';

  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_url,
    body := jsonb_build_object('mode', 'sync'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-mandate-cron-secret', v_secret),
    timeout_milliseconds := 30000
  );
END;
$$;

REVOKE ALL ON FUNCTION public.mandate_run_sync() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mandate_run_sync() TO service_role;
