BEGIN;
SET LOCAL ROLE postgres;

-- Hosted Supabase postgres can use auth, but cannot delegate auth schema USAGE.
-- https://supabase.com/kb/troubleshooting/permission-errors-when-granting-custom-roles-access-to-the-auth-schema-9e32e7
-- A dedicated schema avoids exposing other internal helpers to finance_rpc.
CREATE SCHEMA finance_private AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA finance_private FROM PUBLIC, anon, authenticated, service_role, finance_rpc;
GRANT USAGE ON SCHEMA finance_private TO finance_rpc;

CREATE FUNCTION finance_private.current_user_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT auth.uid(); $$;
ALTER FUNCTION finance_private.current_user_id() OWNER TO postgres;
REVOKE ALL ON FUNCTION finance_private.current_user_id() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION finance_private.current_user_id() TO finance_rpc;

-- postgres has ADMIN OPTION on finance_rpc on hosted Supabase, but its managed
-- membership has SET/INHERIT disabled. Add only a temporary self-granted INHERIT edge.
-- Refuse to overwrite any pre-existing self-granted membership.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_auth_members WHERE roleid = 'finance_rpc'::regrole
    AND member = 'postgres'::regrole AND grantor = 'postgres'::regrole) THEN
    RAISE EXCEPTION 'Unexpected postgres-granted finance_rpc membership; review before migration';
  END IF;
END;
$$;
GRANT finance_rpc TO postgres WITH INHERIT TRUE, SET FALSE;

CREATE OR REPLACE FUNCTION public.finance_create_account(
  p_org_id uuid, p_operation_key uuid, p_name text, p_kind text,
  p_opened_on date, p_opening_minor text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := finance_private.current_user_id();
  account_id uuid := gen_random_uuid();
  opening_id uuid := gen_random_uuid();
  opening bigint;
  clean_name text := btrim(p_name);
  fingerprint text;
  receipt jsonb;
  previous public.finance_command_receipts%ROWTYPE;
BEGIN
  IF actor IS NULL OR p_org_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.my_orgs() AS allowed(org_id) WHERE allowed.org_id = p_org_id
  ) OR public.is_demo_user() THEN
    RAISE EXCEPTION 'Finance account creation forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_operation_key IS NULL OR clean_name IS NULL OR char_length(clean_name) NOT BETWEEN 1 AND 120
    OR p_kind IS NULL OR p_kind NOT IN ('bank', 'cash')
    OR p_opened_on IS NULL OR NOT isfinite(p_opened_on)
    OR p_opening_minor IS NULL OR p_opening_minor !~ '^-?(0|[1-9][0-9]{0,18})$' THEN
    RAISE EXCEPTION 'Invalid Finance account input' USING ERRCODE = '22023';
  END IF;
  opening := p_opening_minor::bigint;
  fingerprint := encode(sha256(convert_to(jsonb_build_array(
    'create_account', clean_name, p_kind, p_opened_on - DATE '2000-01-01', opening::text
  )::text, 'UTF8')), 'hex');
  receipt := jsonb_build_object(
    'account_id', account_id, 'opening_transaction_id', opening_id, 'balance_minor', opening::text
  );

  INSERT INTO public.finance_command_receipts (org_id, user_id, operation_key, command_kind, request_hash, result)
  VALUES (p_org_id, actor, p_operation_key, 'create_account', fingerprint, receipt)
  ON CONFLICT (org_id, user_id, operation_key) DO NOTHING;

  IF NOT FOUND THEN
    SELECT * INTO STRICT previous FROM public.finance_command_receipts AS saved
      WHERE saved.org_id = p_org_id AND saved.user_id = actor AND saved.operation_key = p_operation_key;
    IF previous.command_kind <> 'create_account' OR previous.request_hash <> fingerprint THEN
      RAISE EXCEPTION 'Finance operation key already used for a different request' USING ERRCODE = '23505';
    END IF;
    RETURN previous.result;
  END IF;

  INSERT INTO public.finance_accounts (id, org_id, user_id, name, kind, opened_on)
  VALUES (account_id, p_org_id, actor, clean_name, p_kind, p_opened_on);
  INSERT INTO public.finance_transactions (id, org_id, user_id, account_id, kind, amount_minor, effective_on)
  VALUES (opening_id, p_org_id, actor, account_id, 'opening', opening, p_opened_on);
  RETURN receipt;
END;
$$;

CREATE OR REPLACE FUNCTION public.finance_list_accounts(p_org_id uuid)
RETURNS TABLE (id uuid, name text, kind text, currency text, opened_on date,
  archived_at timestamptz, balance_minor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := finance_private.current_user_id();
BEGIN
  IF actor IS NULL OR p_org_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.my_orgs() AS allowed(org_id) WHERE allowed.org_id = p_org_id
  ) THEN
    RAISE EXCEPTION 'Finance account read forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT a.id, a.name, a.kind, a.currency, a.opened_on, a.archived_at, t.amount_minor::text
    FROM public.finance_accounts AS a
    JOIN public.finance_transactions AS t
      ON (t.org_id, t.user_id, t.account_id) = (a.org_id, a.user_id, a.id) AND t.kind = 'opening'
    WHERE a.org_id = p_org_id AND a.user_id = actor
    ORDER BY a.created_at, a.id;
END;
$$;

REVOKE finance_rpc FROM postgres GRANTED BY postgres;

ALTER POLICY finance_accounts_read ON public.finance_accounts
  USING (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs()));
ALTER POLICY finance_accounts_create ON public.finance_accounts
  WITH CHECK (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs())
    AND NOT (SELECT public.is_demo_user()));
ALTER POLICY finance_transactions_read ON public.finance_transactions
  USING (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs()));
ALTER POLICY finance_transactions_create ON public.finance_transactions
  WITH CHECK (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs())
    AND NOT (SELECT public.is_demo_user()));
ALTER POLICY finance_receipts_read ON public.finance_command_receipts
  USING (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs()));
ALTER POLICY finance_receipts_create ON public.finance_command_receipts
  WITH CHECK (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs())
    AND NOT (SELECT public.is_demo_user()));

COMMIT;
