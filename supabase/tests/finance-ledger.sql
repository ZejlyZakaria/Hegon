-- Disposable PostgreSQL only. Includes the existing hosted-permission regression.
\set ON_ERROR_STOP on
\ir finance-private-actor.sql
CREATE TEMP TABLE ledger_legacy_before AS SELECT to_jsonb(t) AS row FROM public.finance_transactions t;
\echo Ledger counters before migration
\i supabase/checks/schema-drift.sql
SET ROLE postgres;
\ir ../migrations/20261226144536_finance_transaction_ledger.sql
RESET ROLE;
\echo Ledger counters after migration
\i supabase/checks/schema-drift.sql
DO $$ BEGIN
  IF EXISTS(SELECT row FROM ledger_legacy_before EXCEPT SELECT to_jsonb(t)-'operation_id' FROM public.finance_transactions t)
    OR EXISTS(SELECT FROM public.finance_transactions WHERE operation_id IS NOT NULL)
    OR EXISTS(SELECT FROM public.finance_operations) THEN RAISE EXCEPTION 'Existing ledger changed'; END IF;
  IF EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) r(name)
    CROSS JOIN (VALUES('finance_accounts'),('finance_transactions'),('finance_operations'),('finance_command_receipts')) t(name)
    CROSS JOIN (VALUES('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE')) p(name)
    WHERE has_table_privilege(r.name,'public.'||t.name,p.name)) THEN RAISE EXCEPTION 'Direct write rights'; END IF;
  IF has_schema_privilege('finance_rpc','auth','USAGE') OR has_schema_privilege('finance_rpc','public','CREATE')
    OR pg_has_role('finance_rpc','authenticated','MEMBER') OR pg_has_role('postgres','finance_rpc','SET')
    OR pg_has_role('postgres','finance_rpc','USAGE') THEN RAISE EXCEPTION 'Expanded role rights'; END IF;
  IF EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='finance_private' AND has_function_privilege('authenticated',p.oid,'EXECUTE')) THEN
    RAISE EXCEPTION 'Private function exposed'; END IF;
  IF EXISTS(SELECT FROM pg_proc p WHERE pronamespace='public'::regnamespace
    AND proname IN ('finance_record_transaction','finance_cancel_operation','finance_correct_operation','finance_list_transactions')
    AND (NOT prosecdef OR proowner<>'finance_rpc'::regrole OR proconfig IS DISTINCT FROM ARRAY['search_path=""'])) THEN
    RAISE EXCEPTION 'Insecure public RPC'; END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid='finance_private.execute_command(uuid,uuid,text,uuid,text,uuid,uuid,text,date,text)'::regprocedure) THEN
    RAISE EXCEPTION 'Command helper must retain invoker RLS'; END IF;
END; $$;

-- Even an administrative mistaken UPDATE/DELETE must use the audit trail.
DO $$ BEGIN
  BEGIN
    UPDATE public.finance_transactions SET amount_minor=0;
    RAISE EXCEPTION 'Mutable ledger';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
  BEGIN
    DELETE FROM public.finance_transactions;
    RAISE EXCEPTION 'Deletable ledger';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
END; $$;

-- Deferred integrity checks reject a partial transfer even for the DB owner.
DO $$
DECLARE op uuid := gen_random_uuid(); a uuid; b uuid;
BEGIN
  SELECT id INTO a FROM public.finance_accounts WHERE name='Bank';
  SELECT id INTO b FROM public.finance_accounts WHERE name='Cash';
  BEGIN
    INSERT INTO public.finance_operations(id,org_id,user_id,kind,account_id,destination_account_id,amount_minor,effective_on)
    VALUES(op,'10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','transfer',a,b,10,'2026-12-01');
    INSERT INTO public.finance_transactions(id,org_id,user_id,account_id,kind,amount_minor,effective_on,operation_id)
    VALUES(gen_random_uuid(),'10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001',a,'transfer',-10,'2026-12-01',op);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'Incomplete transfer accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
END; $$;
\echo Finance ledger SQL regression passed
