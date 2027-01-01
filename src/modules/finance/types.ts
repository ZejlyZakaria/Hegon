export type AccountKind = "bank" | "cash";

export interface FinanceScope {
  userId: string;
  orgId: string;
}

export interface FinanceAccount {
  id: string;
  name: string;
  kind: AccountKind;
  currency: "EUR";
  opened_on: string;
  archived_at: string | null;
  balance_minor: string;
}

export interface AccountDraft {
  name: string;
  kind: AccountKind;
  openedOn: string;
  openingBalance: string;
}

export type AccountInput = Omit<AccountDraft, "openingBalance"> & { openingMinor: string };

export interface FinanceTransaction {
  id: string;
  operation_id: string | null;
  account_id: string;
  kind: "opening" | "income" | "expense" | "transfer" | "reversal";
  amount_minor: string;
  effective_on: string;
  memo: string;
  created_at: string;
  reverses_operation_id: string | null;
  corrects_operation_id: string | null;
}
export type FinanceCursor = { created_at: string; id: string } | null;
