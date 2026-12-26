import type { FinanceScope } from "../types";

export const FINANCE_KEYS = {
  accounts: ({ userId, orgId }: FinanceScope) => ["finance", "accounts", userId, orgId] as const,
};
