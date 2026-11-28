-- Hourly (minute 7) mandate sync. Applied separately from the schema migration,
-- once the Vault secrets mandate_sync_url / mandate_cron_secret exist.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron not available (%): mandate-sync job not scheduled', SQLERRM;
END;
$$;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.schedule('mandate-sync', '7 * * * *', 'select public.mandate_run_sync()');
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'could not schedule mandate-sync (%)', SQLERRM;
END;
$$;
