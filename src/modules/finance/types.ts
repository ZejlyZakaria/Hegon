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
