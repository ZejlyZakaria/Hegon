BEGIN;
SET LOCAL ROLE postgres;

-- Operations group immutable ledger legs; existing signed openings stay untouched.
CREATE TABLE public.finance_operations (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  -- The composite account FK already references a Wave1A account/user pair.
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('income','expense','transfer','reversal')),
  account_id uuid NOT NULL,
  destination_account_id uuid,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  effective_on date NOT NULL CHECK (isfinite(effective_on)),
  memo text NOT NULL DEFAULT '' CHECK (memo = btrim(memo) AND char_length(memo) <= 500),
  reverses_operation_id uuid UNIQUE,
  corrects_operation_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (org_id,user_id,id),
  FOREIGN KEY (org_id,user_id,account_id) REFERENCES public.finance_accounts(org_id,user_id,id),
  FOREIGN KEY (org_id,user_id,destination_account_id) REFERENCES public.finance_accounts(org_id,user_id,id),
  FOREIGN KEY (org_id,user_id,reverses_operation_id) REFERENCES public.finance_operations(org_id,user_id,id),
  FOREIGN KEY (org_id,user_id,corrects_operation_id) REFERENCES public.finance_operations(org_id,user_id,id),
  CHECK (destination_account_id IS NULL OR destination_account_id <> account_id),
  CHECK ((kind = 'reversal') = (reverses_operation_id IS NOT NULL)),
  CHECK (kind <> 'reversal' OR corrects_operation_id IS NULL),
  CHECK (kind <> 'transfer' OR destination_account_id IS NOT NULL),
  CHECK (kind NOT IN ('income','expense') OR destination_account_id IS NULL),
  CHECK (reverses_operation_id IS DISTINCT FROM id AND corrects_operation_id IS DISTINCT FROM id)
);
ALTER TABLE public.finance_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.finance_operations FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT ON public.finance_operations TO finance_rpc;
CREATE POLICY finance_operations_read ON public.finance_operations FOR SELECT TO finance_rpc
  USING (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs()));
CREATE POLICY finance_operations_create ON public.finance_operations FOR INSERT TO finance_rpc
  WITH CHECK (user_id = (SELECT finance_private.current_user_id()) AND org_id IN (SELECT public.my_orgs())
    AND NOT (SELECT public.is_demo_user()));

ALTER TABLE public.finance_transactions
  DROP CONSTRAINT finance_transactions_kind_check,
  DROP CONSTRAINT finance_transactions_org_id_user_id_account_id_key,
  ADD COLUMN operation_id uuid,
  ADD CONSTRAINT finance_transactions_operation_fk FOREIGN KEY (org_id,user_id,operation_id)
    REFERENCES public.finance_operations(org_id,user_id,id),
  ADD CONSTRAINT finance_transactions_kind_check CHECK (kind IN ('opening','income','expense','transfer','reversal')),
  ADD CONSTRAINT finance_transactions_operation_check CHECK ((kind = 'opening') = (operation_id IS NULL));
CREATE UNIQUE INDEX finance_transactions_one_opening ON public.finance_transactions(org_id,user_id,account_id)
  WHERE kind = 'opening';
CREATE UNIQUE INDEX finance_transactions_operation_account ON public.finance_transactions(operation_id,account_id)
  WHERE operation_id IS NOT NULL;
CREATE INDEX finance_transactions_history ON public.finance_transactions(org_id,user_id,created_at DESC,id DESC);
CREATE INDEX finance_transactions_account_history ON public.finance_transactions(org_id,user_id,account_id,created_at DESC,id DESC);
ALTER TABLE public.finance_command_receipts DROP CONSTRAINT finance_command_receipts_command_kind_check,
  ADD CONSTRAINT finance_command_receipts_command_kind_check
  CHECK (command_kind IN ('create_account','record_transaction','cancel_operation','correct_operation'));

CREATE FUNCTION finance_private.reject_ledger_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Finance ledger entries are immutable; use a cancellation or correction' USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION finance_private.reject_ledger_mutation() FROM PUBLIC,anon,authenticated,service_role,finance_rpc;
CREATE TRIGGER finance_transactions_immutable BEFORE UPDATE OR DELETE ON public.finance_transactions
  FOR EACH ROW EXECUTE FUNCTION finance_private.reject_ledger_mutation();
CREATE TRIGGER finance_operations_immutable BEFORE UPDATE OR DELETE ON public.finance_operations
  FOR EACH ROW EXECUTE FUNCTION finance_private.reject_ledger_mutation();

-- A narrow privileged lock avoids granting UPDATE or auth access to finance_rpc.
-- Locks are held until commit, including against a concurrent account archive.
CREATE FUNCTION finance_private.lock_accounts(p_org uuid,p_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := finance_private.current_user_id(); row record; found_count integer := 0;
BEGIN
  IF actor IS NULL OR public.is_demo_user() OR NOT EXISTS (
    SELECT FROM public.my_orgs() a(org_id) WHERE a.org_id = p_org
  ) OR p_ids IS NULL OR cardinality(p_ids) = 0 OR array_position(p_ids,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Finance account access forbidden' USING ERRCODE = '42501';
  END IF;
  FOR row IN SELECT id,archived_at FROM public.finance_accounts
    WHERE org_id = p_org AND user_id = actor AND id = ANY(p_ids) ORDER BY id FOR UPDATE LOOP
    found_count := found_count + 1;
    IF row.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Archived account cannot receive financial operations' USING ERRCODE = '55000'; END IF;
  END LOOP;
  IF found_count <> (SELECT count(DISTINCT id) FROM unnest(p_ids) a(id)) THEN
    RAISE EXCEPTION 'Finance account access forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION finance_private.lock_accounts(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION finance_private.lock_accounts(uuid,uuid[]) TO finance_rpc;

-- Deferred validation enforces complete operations, not just individual legs.
CREATE FUNCTION finance_private.validate_operation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE op public.finance_operations%ROWTYPE; original public.finance_operations%ROWTYPE; op_id uuid;
  legs integer; matching integer;
BEGIN
  IF TG_TABLE_NAME = 'finance_operations' THEN op_id := NEW.id; ELSE op_id := NEW.operation_id; END IF;
  IF op_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO STRICT op FROM public.finance_operations WHERE id = op_id;
  SELECT count(*) INTO legs FROM public.finance_transactions WHERE operation_id = op_id;
  IF op.kind = 'reversal' THEN
    SELECT * INTO STRICT original FROM public.finance_operations WHERE id = op.reverses_operation_id;
    IF original.kind = 'reversal' OR (op.account_id,op.destination_account_id,op.amount_minor,op.effective_on)
      IS DISTINCT FROM (original.account_id,original.destination_account_id,original.amount_minor,original.effective_on) THEN
      RAISE EXCEPTION 'Invalid reversal metadata' USING ERRCODE = '23514';
    END IF;
    SELECT count(*) INTO matching FROM public.finance_transactions r
      JOIN public.finance_transactions t ON t.operation_id = original.id AND t.account_id = r.account_id
      WHERE r.operation_id = op.id AND r.amount_minor = -t.amount_minor AND r.kind = 'reversal';
    IF legs <> (SELECT count(*) FROM public.finance_transactions WHERE operation_id = original.id) OR matching <> legs THEN
      RAISE EXCEPTION 'Incomplete reversal' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT count(*) INTO matching FROM public.finance_transactions t WHERE t.operation_id = op.id AND t.kind = op.kind
      AND ((t.account_id = op.account_id AND t.amount_minor = CASE WHEN op.kind = 'income' THEN op.amount_minor ELSE -op.amount_minor END)
        OR (op.kind = 'transfer' AND t.account_id = op.destination_account_id AND t.amount_minor = op.amount_minor));
    IF legs <> (CASE WHEN op.kind = 'transfer' THEN 2 ELSE 1 END) OR matching <> legs THEN
      RAISE EXCEPTION 'Incomplete financial operation' USING ERRCODE = '23514';
    END IF;
    IF op.corrects_operation_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.finance_operations WHERE reverses_operation_id = op.corrects_operation_id
    ) THEN RAISE EXCEPTION 'Correction requires a reversal' USING ERRCODE = '23514'; END IF;
  END IF;
  IF EXISTS (SELECT FROM public.finance_transactions t WHERE t.operation_id = op.id
    AND (t.org_id,t.user_id,t.effective_on) IS DISTINCT FROM (op.org_id,op.user_id,op.effective_on)) THEN
    RAISE EXCEPTION 'Ledger metadata mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION finance_private.validate_operation() FROM PUBLIC,anon,authenticated,service_role,finance_rpc;
CREATE CONSTRAINT TRIGGER finance_operation_complete AFTER INSERT ON public.finance_operations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_private.validate_operation();
CREATE CONSTRAINT TRIGGER finance_transaction_complete AFTER INSERT ON public.finance_transactions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_private.validate_operation();

-- Invoker helper: all writes still run with finance_rpc and its RLS policies.
CREATE FUNCTION finance_private.execute_command(p_org uuid,p_key uuid,p_command text,p_target uuid,
  p_kind text,p_account uuid,p_destination uuid,p_amount text,p_date date,p_memo text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE actor uuid := finance_private.current_user_id(); amount bigint; memo text := btrim(coalesce(p_memo,''));
  op_id uuid := gen_random_uuid(); reversal_id uuid := gen_random_uuid(); fingerprint text; result jsonb;
  saved public.finance_command_receipts%ROWTYPE; target public.finance_operations%ROWTYPE; ids uuid[];
BEGIN
  IF actor IS NULL OR public.is_demo_user() OR p_org IS NULL OR NOT EXISTS (
    SELECT FROM public.my_orgs() a(org_id) WHERE a.org_id = p_org
  ) THEN RAISE EXCEPTION 'Finance operation forbidden' USING ERRCODE = '42501'; END IF;
  IF p_key IS NULL OR p_command IS NULL OR p_command NOT IN ('record_transaction','cancel_operation','correct_operation')
    OR (p_command = 'record_transaction' AND p_target IS NOT NULL)
    OR (p_command <> 'record_transaction' AND p_target IS NULL) THEN
    RAISE EXCEPTION 'Invalid Finance command' USING ERRCODE = '22023';
  END IF;
  IF p_command <> 'cancel_operation' THEN
    IF p_kind IS NULL OR p_kind NOT IN ('income','expense','transfer') OR p_account IS NULL
      OR p_amount IS NULL OR p_amount !~ '^[1-9][0-9]{0,18}$' OR p_date IS NULL OR NOT isfinite(p_date)
      OR p_date > (clock_timestamp() AT TIME ZONE 'Europe/Paris')::date OR char_length(memo) > 500
      OR (p_kind = 'transfer' AND (p_destination IS NULL OR p_destination = p_account))
      OR (p_kind <> 'transfer' AND p_destination IS NOT NULL) THEN
      RAISE EXCEPTION 'Invalid Finance transaction' USING ERRCODE = '22023';
    END IF;
    amount := p_amount::bigint;
  ELSIF p_kind IS NOT NULL OR p_account IS NOT NULL OR p_destination IS NOT NULL
    OR p_amount IS NOT NULL OR p_date IS NOT NULL OR memo <> '' THEN
    RAISE EXCEPTION 'Unexpected cancellation fields' USING ERRCODE = '22023';
  END IF;
  fingerprint := encode(sha256(convert_to(jsonb_build_array(p_command,p_target,p_kind,p_account,p_destination,
    amount::text,p_date - DATE '2000-01-01',memo)::text,'UTF8')),'hex');
  result := CASE WHEN p_command = 'cancel_operation' THEN jsonb_build_object('reversal_operation_id',reversal_id,'reverses_operation_id',p_target)
    WHEN p_command = 'correct_operation' THEN jsonb_build_object('operation_id',op_id,'reversal_operation_id',reversal_id,'corrects_operation_id',p_target)
    ELSE jsonb_build_object('operation_id',op_id) END;
  INSERT INTO public.finance_command_receipts(org_id,user_id,operation_key,command_kind,request_hash,result)
    VALUES(p_org,actor,p_key,p_command,fingerprint,result) ON CONFLICT(org_id,user_id,operation_key) DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT saved FROM public.finance_command_receipts WHERE org_id=p_org AND user_id=actor AND operation_key=p_key;
    IF saved.command_kind <> p_command OR saved.request_hash <> fingerprint THEN
      RAISE EXCEPTION 'Finance operation key already used for a different request' USING ERRCODE = '23505';
    END IF;
    RETURN saved.result;
  END IF;
  ids := array_remove(ARRAY[p_account,p_destination],NULL);
  IF p_target IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('finance-operation:' || p_org::text || ':' || actor::text || ':' || p_target::text,0));
    SELECT * INTO target FROM public.finance_operations WHERE id=p_target AND org_id=p_org AND user_id=actor;
    IF NOT FOUND THEN RAISE EXCEPTION 'Finance operation access forbidden' USING ERRCODE = '42501'; END IF;
    IF target.kind = 'reversal' OR EXISTS (SELECT FROM public.finance_operations WHERE reverses_operation_id=p_target) THEN
      RAISE EXCEPTION 'Operation already reversed or not reversible' USING ERRCODE = '55000';
    END IF;
    ids := ids || array_remove(ARRAY[target.account_id,target.destination_account_id],NULL);
  END IF;
  PERFORM finance_private.lock_accounts(p_org,ids);
  IF p_command <> 'cancel_operation' AND EXISTS (SELECT FROM public.finance_accounts
    WHERE id=ANY(array_remove(ARRAY[p_account,p_destination],NULL)) AND opened_on > p_date) THEN
    RAISE EXCEPTION 'Transaction precedes account opening' USING ERRCODE = '22023';
  END IF;
  IF p_target IS NOT NULL THEN
    -- Retain the original effective date; created_at records the actual audit time.
    INSERT INTO public.finance_operations(id,org_id,user_id,kind,account_id,destination_account_id,amount_minor,effective_on,memo,reverses_operation_id)
      VALUES(reversal_id,p_org,actor,'reversal',target.account_id,target.destination_account_id,target.amount_minor,target.effective_on,'',target.id);
    INSERT INTO public.finance_transactions(id,org_id,user_id,account_id,kind,amount_minor,effective_on,operation_id)
      SELECT gen_random_uuid(),p_org,actor,account_id,'reversal',-amount_minor,effective_on,reversal_id
      FROM public.finance_transactions WHERE operation_id=target.id;
  END IF;
  IF p_command <> 'cancel_operation' THEN
    INSERT INTO public.finance_operations(id,org_id,user_id,kind,account_id,destination_account_id,amount_minor,effective_on,memo,corrects_operation_id)
      VALUES(op_id,p_org,actor,p_kind,p_account,p_destination,amount,p_date,memo,p_target);
    INSERT INTO public.finance_transactions(id,org_id,user_id,account_id,kind,amount_minor,effective_on,operation_id)
      VALUES(gen_random_uuid(),p_org,actor,p_account,p_kind,CASE WHEN p_kind='income' THEN amount ELSE -amount END,p_date,op_id);
    IF p_kind = 'transfer' THEN
      INSERT INTO public.finance_transactions(id,org_id,user_id,account_id,kind,amount_minor,effective_on,operation_id)
        VALUES(gen_random_uuid(),p_org,actor,p_destination,p_kind,amount,p_date,op_id);
    END IF;
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION finance_private.execute_command(uuid,uuid,text,uuid,text,uuid,uuid,text,date,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION finance_private.execute_command(uuid,uuid,text,uuid,text,uuid,uuid,text,date,text) TO finance_rpc;

-- Preserve the managed admin membership; remove only this transaction's edge.
DO $$ BEGIN
  IF EXISTS(SELECT FROM pg_auth_members WHERE roleid='finance_rpc'::regrole AND member='postgres'::regrole AND grantor='postgres'::regrole) THEN
    RAISE EXCEPTION 'Unexpected postgres-granted finance_rpc membership';
  END IF;
END; $$;
GRANT finance_rpc TO postgres WITH INHERIT TRUE, SET TRUE;

CREATE FUNCTION public.finance_record_transaction(p_org_id uuid,p_operation_key uuid,p_kind text,p_account_id uuid,
  p_amount_minor text,p_effective_on date,p_memo text DEFAULT '',p_destination_account_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT finance_private.execute_command(p_org_id,p_operation_key,'record_transaction',NULL,p_kind,p_account_id,p_destination_account_id,p_amount_minor,p_effective_on,p_memo);
$$;
CREATE FUNCTION public.finance_cancel_operation(p_org_id uuid,p_operation_key uuid,p_operation_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT finance_private.execute_command(p_org_id,p_operation_key,'cancel_operation',p_operation_id,NULL,NULL,NULL,NULL,NULL,NULL);
$$;
CREATE FUNCTION public.finance_correct_operation(p_org_id uuid,p_operation_key uuid,p_operation_id uuid,p_kind text,p_account_id uuid,
  p_amount_minor text,p_effective_on date,p_memo text DEFAULT '',p_destination_account_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT finance_private.execute_command(p_org_id,p_operation_key,'correct_operation',p_operation_id,p_kind,p_account_id,p_destination_account_id,p_amount_minor,p_effective_on,p_memo);
$$;

CREATE OR REPLACE FUNCTION public.finance_list_accounts(p_org_id uuid)
RETURNS TABLE(id uuid,name text,kind text,currency text,opened_on date,archived_at timestamptz,balance_minor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := finance_private.current_user_id();
BEGIN
  IF actor IS NULL OR p_org_id IS NULL OR NOT EXISTS (SELECT FROM public.my_orgs() a(org_id) WHERE a.org_id=p_org_id) THEN
    RAISE EXCEPTION 'Finance account read forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT a.id,a.name,a.kind,a.currency,a.opened_on,a.archived_at,coalesce(sum(t.amount_minor),0)::text
    FROM public.finance_accounts a LEFT JOIN public.finance_transactions t
      ON (t.org_id,t.user_id,t.account_id)=(a.org_id,a.user_id,a.id)
    WHERE a.org_id=p_org_id AND a.user_id=actor GROUP BY a.id ORDER BY a.created_at,a.id;
END;
$$;

CREATE FUNCTION public.finance_list_transactions(p_org_id uuid,p_account_id uuid DEFAULT NULL,p_limit integer DEFAULT 50,
  p_before_created_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL)
RETURNS TABLE(id uuid,operation_id uuid,account_id uuid,kind text,amount_minor text,effective_on date,memo text,
  created_at timestamptz,reverses_operation_id uuid,corrects_operation_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := finance_private.current_user_id();
BEGIN
  IF actor IS NULL OR p_org_id IS NULL OR NOT EXISTS(SELECT FROM public.my_orgs() a(org_id) WHERE a.org_id=p_org_id)
    OR (p_account_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.finance_accounts a WHERE a.id=p_account_id AND a.org_id=p_org_id AND a.user_id=actor)) THEN
    RAISE EXCEPTION 'Finance history access forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 OR (p_before_created_at IS NULL) <> (p_before_id IS NULL)
    OR (p_before_created_at IS NOT NULL AND NOT isfinite(p_before_created_at)) THEN
    RAISE EXCEPTION 'Invalid Finance history page' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT t.id,t.operation_id,t.account_id,t.kind,t.amount_minor::text,t.effective_on,coalesce(o.memo,''),
    t.created_at,o.reverses_operation_id,o.corrects_operation_id
    FROM public.finance_transactions t LEFT JOIN public.finance_operations o ON o.id=t.operation_id
    WHERE t.org_id=p_org_id AND t.user_id=actor AND (p_account_id IS NULL OR t.account_id=p_account_id)
      AND (p_before_created_at IS NULL OR (t.created_at,t.id)<(p_before_created_at,p_before_id))
    ORDER BY t.created_at DESC,t.id DESC LIMIT p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.finance_record_transaction(uuid,uuid,text,uuid,text,date,text,uuid),
  public.finance_cancel_operation(uuid,uuid,uuid),public.finance_correct_operation(uuid,uuid,uuid,text,uuid,text,date,text,uuid),
  public.finance_list_transactions(uuid,uuid,integer,timestamptz,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.finance_record_transaction(uuid,uuid,text,uuid,text,date,text,uuid),
  public.finance_cancel_operation(uuid,uuid,uuid),public.finance_correct_operation(uuid,uuid,uuid,text,uuid,text,date,text,uuid),
  public.finance_list_transactions(uuid,uuid,integer,timestamptz,uuid) TO authenticated;
GRANT CREATE ON SCHEMA public TO finance_rpc;
ALTER FUNCTION public.finance_record_transaction(uuid,uuid,text,uuid,text,date,text,uuid) OWNER TO finance_rpc;
ALTER FUNCTION public.finance_cancel_operation(uuid,uuid,uuid) OWNER TO finance_rpc;
ALTER FUNCTION public.finance_correct_operation(uuid,uuid,uuid,text,uuid,text,date,text,uuid) OWNER TO finance_rpc;
ALTER FUNCTION public.finance_list_transactions(uuid,uuid,integer,timestamptz,uuid) OWNER TO finance_rpc;
REVOKE CREATE ON SCHEMA public FROM finance_rpc;
REVOKE finance_rpc FROM postgres GRANTED BY postgres;
COMMIT;
