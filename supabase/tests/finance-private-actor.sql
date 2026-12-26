-- DESTRUCTIVE FIXTURES: disposable PostgreSQL only, psql from repository root.
\set ON_ERROR_STOP on
\ir finance-foundation.sql

-- Reproduce the managed Auth owners, non-superuser migration role and exact
-- postgres -> finance_rpc membership options observed read-only in production.
CREATE ROLE supabase_admin NOLOGIN SUPERUSER;
CREATE ROLE supabase_auth_admin NOLOGIN;
CREATE ROLE postgres LOGIN CREATEROLE CREATEDB BYPASSRLS INHERIT NOSUPERUSER;
ALTER DATABASE postgres OWNER TO postgres;
ALTER SCHEMA public OWNER TO postgres;
ALTER SCHEMA auth OWNER TO supabase_admin;
GRANT USAGE ON SCHEMA auth TO postgres, anon, authenticated, service_role;
GRANT USAGE, CREATE ON SCHEMA auth TO supabase_auth_admin;
REVOKE ALL ON SCHEMA auth FROM finance_rpc;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
ALTER FUNCTION auth.uid() OWNER TO supabase_auth_admin;
ALTER TABLE auth.users OWNER TO supabase_auth_admin;
ALTER TABLE public.organization_members RENAME TO memberships;
CREATE OR REPLACE FUNCTION "public"."my_orgs"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    AS $$
  SELECT org_id
  FROM public.memberships
  WHERE user_id = auth.uid();
$$;
CREATE OR REPLACE FUNCTION "public"."is_demo_user"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT COALESCE((SELECT is_demo FROM public.profiles WHERE id = auth.uid()), false);
$$;
ALTER FUNCTION public.my_orgs() OWNER TO postgres;
ALTER FUNCTION public.is_demo_user() OWNER TO postgres;
ALTER TABLE public.memberships OWNER TO postgres;
ALTER TABLE public.profiles OWNER TO postgres;
ALTER TABLE public.organizations OWNER TO postgres;
ALTER TABLE public.finance_accounts OWNER TO postgres;
ALTER TABLE public.finance_transactions OWNER TO postgres;
ALTER TABLE public.finance_command_receipts OWNER TO postgres;
SET ROLE supabase_admin;
GRANT finance_rpc TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
RESET ROLE;

CREATE TEMP TABLE finance_before AS SELECT
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.finance_accounts a) accounts,
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.finance_transactions a) transactions,
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY operation_key) FROM public.finance_command_receipts a) receipts,
 (SELECT jsonb_agg(to_jsonb(m) ORDER BY roleid,member,grantor) FROM pg_auth_members m) memberships,
 (SELECT nspacl FROM pg_namespace WHERE nspname='auth') auth_acl,
 pg_get_functiondef('public.my_orgs()'::regprocedure) my_orgs,
 pg_get_functiondef('public.is_demo_user()'::regprocedure) is_demo_user;
CREATE TEMP TABLE finance_functions_before AS
 SELECT p.oid,p.proowner,p.proacl,p.proconfig,p.prorettype,p.proargtypes,p.proallargtypes,p.proargnames,p.proargmodes,p.prosrc
 FROM pg_proc p WHERE oid IN ('public.finance_list_accounts(uuid)'::regprocedure,
 'public.finance_create_account(uuid,uuid,text,text,date,text)'::regprocedure);
CREATE TEMP TABLE finance_policies_before AS SELECT * FROM pg_policies
 WHERE schemaname='public' AND tablename LIKE 'finance_%';
\echo Managed fixture counters before repair
\i supabase/checks/schema-drift.sql

SET ROLE postgres;
DO $$ BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
    OR has_schema_privilege('postgres','auth','USAGE WITH GRANT OPTION')
    OR has_schema_privilege('finance_rpc','auth','USAGE')
    OR pg_has_role('postgres','finance_rpc','SET')
    OR pg_has_role('postgres','finance_rpc','USAGE') THEN
    RAISE EXCEPTION 'Fixture does not reproduce hosted permissions';
  END IF;
END; $$;
-- Confirm the old direct GRANT is ineffective under the migration role.
GRANT USAGE ON SCHEMA auth TO finance_rpc;
RESET ROLE;
SET ROLE authenticated;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  PERFORM public.finance_list_accounts('10000000-0000-0000-0000-000000000001');
  RAISE EXCEPTION 'Unfixed hosted RPC unexpectedly worked';
EXCEPTION WHEN insufficient_privilege THEN
  IF SQLERRM <> 'permission denied for schema auth' THEN RAISE; END IF;
END; $$;
RESET ROLE;

-- Run the actual migration as non-superuser postgres, never as test superuser.
SET ROLE postgres;
\ir ../migrations/20261225222107_finance_private_actor.sql
DO $$ BEGIN
  IF current_user <> 'postgres' OR (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) THEN
    RAISE EXCEPTION 'Migration escaped the non-superuser postgres role';
  END IF;
END; $$;
RESET ROLE;
\echo Managed fixture counters after repair
\i supabase/checks/schema-drift.sql

DO $$
DECLARE saved record;
BEGIN
  SELECT * INTO saved FROM finance_before;
  IF saved.accounts IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.finance_accounts a)
    OR saved.transactions IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.finance_transactions a)
    OR saved.receipts IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(a) ORDER BY operation_key) FROM public.finance_command_receipts a)
    OR saved.memberships IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(m) ORDER BY roleid,member,grantor) FROM pg_auth_members m)
    OR saved.auth_acl IS DISTINCT FROM (SELECT nspacl FROM pg_namespace WHERE nspname='auth')
    OR saved.my_orgs IS DISTINCT FROM pg_get_functiondef('public.my_orgs()'::regprocedure)
    OR saved.is_demo_user IS DISTINCT FROM pg_get_functiondef('public.is_demo_user()'::regprocedure) THEN
    RAISE EXCEPTION 'Migration changed data, memberships, auth grants or shared functions';
  END IF;
  IF EXISTS (SELECT FROM finance_functions_before b JOIN pg_proc p ON p.oid=b.oid
    WHERE (b.proowner,b.proacl,b.proconfig,b.prorettype,b.proargtypes,b.proallargtypes,b.proargnames,b.proargmodes)
      IS DISTINCT FROM (p.proowner,p.proacl,p.proconfig,p.prorettype,p.proargtypes,p.proallargtypes,p.proargnames,p.proargmodes)
    OR p.prosrc <> replace(b.prosrc,'auth.uid()','finance_private.current_user_id()')) THEN
    RAISE EXCEPTION 'RPC contract, owner, ACL or business logic changed';
  END IF;
  IF EXISTS (SELECT FROM finance_policies_before b JOIN pg_policies p
    USING(schemaname,tablename,policyname) WHERE
    (p.permissive,p.roles,p.cmd,p.qual,p.with_check) IS DISTINCT FROM
    (b.permissive,b.roles,b.cmd,replace(replace(b.qual,'auth.uid()','finance_private.current_user_id()'),' AS uid',' AS current_user_id'),
      replace(replace(b.with_check,'auth.uid()','finance_private.current_user_id()'),' AS uid',' AS current_user_id'))) THEN
    RAISE EXCEPTION 'Policy changed beyond identity accessor';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename LIKE 'finance_%') <> 6 THEN
    RAISE EXCEPTION 'Six Finance policies expected';
  END IF;
  IF has_schema_privilege('finance_rpc','auth','USAGE')
    OR has_schema_privilege('finance_rpc','finance_private','CREATE')
    OR pg_has_role('finance_rpc','authenticated','MEMBER')
    OR pg_has_role('postgres','finance_rpc','SET') THEN
    RAISE EXCEPTION 'Role privileges expanded';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='finance_rpc' AND (rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit))
    OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relname IN ('finance_accounts','finance_transactions','finance_command_receipts') AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'RLS role or tables weakened';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_proc WHERE oid='finance_private.current_user_id()'::regprocedure
    AND proowner='postgres'::regrole AND prosecdef AND provolatile='s'
    AND proconfig=ARRAY['search_path=""'] AND pronargs=0 AND prorettype='uuid'::regtype)
    OR NOT has_schema_privilege('finance_rpc','finance_private','USAGE')
    OR NOT has_function_privilege('finance_rpc','finance_private.current_user_id()','EXECUTE') THEN
    RAISE EXCEPTION 'Private identity helper not secured';
  END IF;
  IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.oid='finance_private.current_user_id()'::regprocedure
      AND a.grantee NOT IN ('postgres'::regrole,'finance_rpc'::regrole)) THEN
    RAISE EXCEPTION 'Private helper has unexpected execution grants';
  END IF;
  IF EXISTS (SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) r(role_name)
    WHERE has_schema_privilege(r.role_name,'finance_private','USAGE')
      OR has_function_privilege(r.role_name,'finance_private.current_user_id()','EXECUTE')) THEN
    RAISE EXCEPTION 'Application role can directly use the private helper';
  END IF;
  IF EXISTS (SELECT FROM (VALUES('anon'),('authenticated'),('service_role')) r(role_name)
    CROSS JOIN (VALUES('finance_accounts'),('finance_transactions'),('finance_command_receipts')) t(table_name)
    CROSS JOIN (VALUES('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) g(privilege)
    WHERE has_table_privilege(r.role_name,'public.'||t.table_name,g.privilege)) THEN
    RAISE EXCEPTION 'Direct Finance table access enabled';
  END IF;
END;
$$;

-- Exercise RLS directly: RPC WHERE clauses cannot hide a defective policy.
SET ROLE finance_rpc;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF finance_private.current_user_id() <> '00000000-0000-0000-0000-000000000001'::uuid
    OR (SELECT count(*) FROM public.finance_accounts) <> 3
    OR (SELECT count(*) FROM public.finance_transactions) <> 3
    OR (SELECT count(*) FROM public.finance_command_receipts) <> 3 THEN
    RAISE EXCEPTION 'Identity helper or RLS user scope failed';
  END IF;
  BEGIN
    INSERT INTO public.finance_accounts(id,org_id,user_id,name,kind,opened_on)
    VALUES(gen_random_uuid(),'10000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002','Foreign owner','bank','2026-12-25');
    RAISE EXCEPTION 'RLS foreign owner allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.finance_accounts(id,org_id,user_id,name,kind,opened_on)
    VALUES(gen_random_uuid(),'10000000-0000-0000-0000-000000000002',
      '00000000-0000-0000-0000-000000000001','Foreign org','bank','2026-12-25');
    RAISE EXCEPTION 'RLS foreign organization allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END; $$;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.finance_accounts) <> 1 THEN RAISE EXCEPTION 'Second user RLS failed'; END IF;
END; $$;
SET request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
DO $$ BEGIN
  INSERT INTO public.finance_accounts(id,org_id,user_id,name,kind,opened_on)
  VALUES(gen_random_uuid(),'10000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000003','Demo','cash','2026-12-25');
  RAISE EXCEPTION 'RLS demo write allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL; END; $$;
RESET request.jwt.claim.sub;
DO $$ BEGIN
  IF finance_private.current_user_id() IS NOT NULL OR EXISTS(SELECT FROM public.finance_accounts) THEN
    RAISE EXCEPTION 'Missing identity accepted';
  END IF;
END; $$;
RESET ROLE;
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM finance_private.current_user_id();
  RAISE EXCEPTION 'Authenticated private helper invocation allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL; END; $$;
RESET ROLE;
RESET request.jwt.claim.sub;
\echo Finance hosted private identity regression passed
