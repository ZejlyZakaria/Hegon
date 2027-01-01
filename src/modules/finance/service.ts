import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountInput, FinanceAccount, FinanceCursor, FinanceTransaction } from "./types";
import { parseAccounts, parseAccountReceipt, parseTransactions } from "./lib/rpc-contract";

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

export const FINANCE_HISTORY_PAGE_SIZE = 50;
export async function listFinanceTransactions(db: SupabaseClient, orgId: string, cursor: FinanceCursor, signal?: AbortSignal): Promise<FinanceTransaction[]> {
  const request = db.rpc("finance_list_transactions", {
    p_org_id: orgId, p_account_id: null, p_limit: FINANCE_HISTORY_PAGE_SIZE,
    p_before_created_at: cursor?.created_at ?? null, p_before_id: cursor?.id ?? null,
  });
  if (signal) request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return parseTransactions(data);
}

// Aggregates are published only once every page has loaded, never from a partial history.
export async function listCompleteFinanceHistory(db: SupabaseClient, orgId: string, signal?: AbortSignal) {
  const entries: FinanceTransaction[] = [];
  let cursor: FinanceCursor = null;
  let previousId: string | undefined;
  // eslint-disable-next-line no-restricted-syntax -- Keyset pagination is required for complete, exact cashflow totals.
  while (true) {
    const page = await listFinanceTransactions(db, orgId, cursor, signal);
    entries.push(...page);
    if (page.length < FINANCE_HISTORY_PAGE_SIZE) return entries;
    const last = page[page.length - 1];
    if (last.id === previousId) throw new Error("Finance pagination did not advance.");
    previousId = last.id;
    cursor = { created_at: last.created_at, id: last.id };
  }
}
