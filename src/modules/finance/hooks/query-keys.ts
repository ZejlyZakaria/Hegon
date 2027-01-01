import type { FinanceScope } from "../types";

export const FINANCE_KEYS = {
  accounts: ({ userId, orgId }: FinanceScope) => ["finance", "accounts", userId, orgId] as const,
  cashflow: ({ userId, orgId }: FinanceScope) => ["finance", "cashflow", userId, orgId] as const,
  history: ({ userId, orgId }: FinanceScope) => ["finance", "history", userId, orgId] as const,
};
