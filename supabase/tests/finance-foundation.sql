-- Run only against a disposable PostgreSQL cluster using psql from the repository root.
\set ON_ERROR_STOP on
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA cron;
CREATE TABLE cron.job (active boolean);
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE public.organizations (id uuid PRIMARY KEY);
CREATE TABLE public.profiles (id uuid PRIMARY KEY, is_demo boolean NOT NULL);
CREATE TABLE public.organization_members (org_id uuid, user_id uuid);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
CREATE FUNCTION public.my_orgs() RETURNS SETOF uuid LANGUAGE sql STABLE
SECURITY DEFINER SET search_path = '' AS $$
  SELECT org_id FROM public.organization_members WHERE user_id = auth.uid()
$$;
CREATE FUNCTION public.is_demo_user() RETURNS boolean LANGUAGE sql STABLE
SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT is_demo FROM public.profiles WHERE id = auth.uid()), false)
$$;

\echo Baseline schema counters
\i supabase/checks/schema-drift.sql
\ir ../migrations/20261216000000_finance_foundation.sql
\echo Schema counters with Finance
\i supabase/checks/schema-drift.sql

INSERT INTO auth.users VALUES ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002'), ('00000000-0000-0000-0000-000000000003');
INSERT INTO public.organizations VALUES ('10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000002');
INSERT INTO public.organization_members VALUES
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003');
INSERT INTO public.profiles VALUES ('00000000-0000-0000-0000-000000000003', true);

-- Fail at the last insert, after the account and receipt have been attempted.
CREATE FUNCTION public.finance_test_reject_opening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amount_minor = 876 THEN
    RAISE EXCEPTION 'Injected opening failure' USING ERRCODE = 'P0876';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_test_reject_opening BEFORE INSERT ON public.finance_transactions
  FOR EACH ROW EXECUTE FUNCTION public.finance_test_reject_opening();

SET ROLE authenticated;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO $$
DECLARE
  org constant uuid := '10000000-0000-0000-0000-000000000001';
  key constant uuid := '20000000-0000-0000-0000-000000000001';
  first_result jsonb;
BEGIN
  first_result := public.finance_create_account(org, key, 'Bank', 'bank', '2026-12-01', '9007199254740993');
  IF jsonb_typeof(first_result->'balance_minor') <> 'string'
    OR first_result->>'balance_minor' <> '9007199254740993'
    OR first_result IS DISTINCT FROM public.finance_create_account(org, key, 'Bank', 'bank', '2026-12-01', '9007199254740993') THEN
    RAISE EXCEPTION 'Exactness or replay failed';
  END IF;
  PERFORM public.finance_create_account(org, gen_random_uuid(), 'Cash', 'cash', '2026-12-01', '0');
  PERFORM public.finance_create_account(org, gen_random_uuid(), 'Overdraft', 'bank', '2026-12-01', '-101');
  IF (SELECT array_agg(balance_minor ORDER BY name) FROM public.finance_list_accounts(org))
    IS DISTINCT FROM ARRAY['9007199254740993', '0', '-101'] THEN RAISE EXCEPTION 'Wrong balances'; END IF;
  BEGIN
    PERFORM public.finance_create_account(org, key, 'Changed', 'bank', '2026-12-01', '1');
    RAISE EXCEPTION 'Changed replay accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.finance_create_account(org, gen_random_uuid(), 'Failure', 'bank', '2026-12-01', '876');
    RAISE EXCEPTION 'Injected failure did not run';
  EXCEPTION WHEN SQLSTATE 'P0876' THEN NULL;
  END;
  BEGIN
    UPDATE public.finance_accounts SET name = 'forbidden';
    RAISE EXCEPTION 'Direct update allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.finance_create_account('10000000-0000-0000-0000-000000000002', gen_random_uuid(),
      'Foreign', 'bank', '2026-12-01', '0');
    RAISE EXCEPTION 'Foreign organization accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.finance_list_accounts('10000000-0000-0000-0000-000000000001')) THEN
    RAISE EXCEPTION 'Same organization user leaked';
  END IF;
  PERFORM public.finance_create_account('10000000-0000-0000-0000-000000000002', gen_random_uuid(),
    'Other organization', 'bank', '2026-12-01', '211');
  IF EXISTS (SELECT FROM public.finance_list_accounts('10000000-0000-0000-0000-000000000001')) THEN
    RAISE EXCEPTION 'Own account leaked across organizations';
  END IF;
END;
$$;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
DO $$
BEGIN
  PERFORM public.finance_create_account('10000000-0000-0000-0000-000000000001', gen_random_uuid(),
    'Demo', 'bank', '2026-12-01', '0');
  RAISE EXCEPTION 'Demo write allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END;
$$;
RESET request.jwt.claim.sub;
DO $$
BEGIN
  PERFORM public.finance_create_account('10000000-0000-0000-0000-000000000001', gen_random_uuid(),
    'No identity', 'bank', '2026-12-01', '0');
  RAISE EXCEPTION 'Missing identity accepted';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END;
$$;
SET ROLE anon;
DO $$
BEGIN
  PERFORM public.finance_create_account('10000000-0000-0000-0000-000000000001', gen_random_uuid(),
    'Anonymous', 'bank', '2026-12-01', '0');
  RAISE EXCEPTION 'Anonymous write allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END;
$$;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.finance_accounts) <> 4
    OR (SELECT count(*) FROM public.finance_transactions) <> 4
    OR (SELECT count(*) FROM public.finance_command_receipts) <> 4 THEN
    RAISE EXCEPTION 'Partial or duplicate write';
  END IF;
  IF EXISTS (
    SELECT FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS roles(role_name)
    CROSS JOIN (VALUES ('finance_accounts'), ('finance_transactions'), ('finance_command_receipts')) AS tables(table_name)
    CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS grants(privilege)
    WHERE has_table_privilege(roles.role_name, 'public.' || tables.table_name, grants.privilege)
  ) THEN RAISE EXCEPTION 'Direct write privilege granted'; END IF;
END;
$$;
\echo Finance sequential regression passed
