import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountInput, FinanceAccount } from "./types";
import { parseAccounts, parseAccountReceipt } from "./lib/rpc-contract";

export async function listFinanceAccounts(db: SupabaseClient, orgId: string, signal?: AbortSignal): Promise<FinanceAccount[]> {
  const accounts: FinanceAccount[] = [];
  const pageSize = 500;
  // eslint-disable-next-line no-restricted-syntax -- Range pagination makes totals include every account.
  for (let offset = 0; ; offset += pageSize) {
    const request = db.rpc("finance_list_accounts", { p_org_id: orgId })
      .order("id").range(offset, offset + pageSize - 1);
    if (signal) request.abortSignal(signal);
    const { data, error } = await request;
    if (error) throw error;
    const page = parseAccounts(data);
    accounts.push(...page);
    if (page.length < pageSize) return accounts;
  }
}

export async function createFinanceAccount(db: SupabaseClient, orgId: string, operationKey: string, input: AccountInput) {
  const { data, error } = await db.rpc("finance_create_account", {
    p_org_id: orgId,
    p_operation_key: operationKey,
    p_name: input.name,
    p_kind: input.kind,
    p_opened_on: input.openedOn,
    p_opening_minor: input.openingMinor,
  });
  if (error) throw error;
  return parseAccountReceipt(data, input.openingMinor);
}

export async function getFinanceContext(db: SupabaseClient, userId: string) {
  const [memberships, profile] = await Promise.all([
    db.from("memberships").select("org_id").eq("user_id", userId)
      .order("created_at").order("org_id"),
    db.from("profiles").select("is_demo").eq("id", userId).maybeSingle(),
  ]);
  if (memberships.error) throw memberships.error;
  if (profile.error) throw profile.error;
  return {
    orgIds: memberships.data.map((membership) => membership.org_id as string),
    canCreate: profile.data?.is_demo === false,
  };
}
