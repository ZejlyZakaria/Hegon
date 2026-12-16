BEGIN;

-- Owns only the Finance RPCs, never the underlying tables. RLS still applies.
CREATE ROLE finance_rpc NOLOGIN NOINHERIT NOBYPASSRLS;
GRANT finance_rpc TO CURRENT_USER;
GRANT USAGE, CREATE ON SCHEMA public TO finance_rpc;
GRANT USAGE ON SCHEMA auth TO finance_rpc;
GRANT EXECUTE ON FUNCTION auth.uid(), public.my_orgs(), public.is_demo_user() TO finance_rpc;

CREATE TABLE public.finance_accounts (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('bank', 'cash')),
  currency text NOT NULL DEFAULT 'EUR' CHECK (currency = 'EUR'),
  opened_on date NOT NULL CHECK (isfinite(opened_on)),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz CHECK (archived_at >= created_at),
  UNIQUE (org_id, user_id, id)
);

-- Wave 1A admits only openings. Later movements need their own constraints and commands.
CREATE TABLE public.finance_transactions (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  account_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind = 'opening'),
  amount_minor bigint NOT NULL,
  effective_on date NOT NULL CHECK (isfinite(effective_on)),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, user_id, account_id)
    REFERENCES public.finance_accounts(org_id, user_id, id),
  UNIQUE (org_id, user_id, account_id)
);

CREATE TABLE public.finance_command_receipts (
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  operation_key uuid NOT NULL,
  command_kind text NOT NULL CHECK (command_kind = 'create_account'),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id, operation_key)
);

ALTER TABLE public.finance_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_command_receipts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.finance_accounts, public.finance_transactions, public.finance_command_receipts
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.finance_accounts, public.finance_transactions,
  public.finance_command_receipts TO finance_rpc;

CREATE POLICY finance_accounts_read ON public.finance_accounts FOR SELECT TO finance_rpc
  USING (user_id = (SELECT auth.uid()) AND org_id IN (SELECT public.my_orgs()));
CREATE POLICY finance_accounts_create ON public.finance_accounts FOR INSERT TO finance_rpc
  WITH CHECK (user_id = (SELECT auth.uid()) AND org_id IN (SELECT public.my_orgs())
    AND NOT (SELECT public.is_demo_user()));
CREATE POLICY finance_transactions_read ON public.finance_transactions FOR SELECT TO finance_rpc
  USING (user_id = (SELECT auth.uid()) AND org_id IN (SELECT public.my_orgs()));
CREATE POLICY finance_transactions_create ON public.finance_transactions FOR INSERT TO finance_rpc
  WITH CHECK (user_id = (SELECT auth.uid()) AND org_id IN (SELECT public.my_orgs())
    AND NOT (SELECT public.is_demo_user()));
CREATE POLICY finance_receipts_read ON public.finance_command_receipts FOR SELECT TO finance_rpc
  USING (user_id = (SELECT auth.uid()) AND org_id IN (SELECT public.my_orgs()));
CREATE POLICY finance_receipts_create ON public.finance_command_receipts FOR INSERT TO finance_rpc
  WITH CHECK (user_id = (SELECT auth.uid()) AND org_id IN (SELECT public.my_orgs())
    AND NOT (SELECT public.is_demo_user()));

CREATE FUNCTION public.finance_create_account(
  p_org_id uuid, p_operation_key uuid, p_name text, p_kind text,
  p_opened_on date, p_opening_minor text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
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

CREATE FUNCTION public.finance_list_accounts(p_org_id uuid)
RETURNS TABLE (id uuid, name text, kind text, currency text, opened_on date,
  archived_at timestamptz, balance_minor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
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

REVOKE ALL ON FUNCTION public.finance_create_account(uuid, uuid, text, text, date, text),
  public.finance_list_accounts(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finance_create_account(uuid, uuid, text, text, date, text),
  public.finance_list_accounts(uuid) TO authenticated;
ALTER FUNCTION public.finance_create_account(uuid, uuid, text, text, date, text) OWNER TO finance_rpc;
ALTER FUNCTION public.finance_list_accounts(uuid) OWNER TO finance_rpc;
REVOKE CREATE ON SCHEMA public FROM finance_rpc;
REVOKE finance_rpc FROM CURRENT_USER;

COMMIT;
