import { useQuery } from "@tanstack/react-query";
import { createClient } from "@/infrastructure/supabase/client";
import { STALE } from "@/shared/lib/stale";
import { FINANCE_KEYS } from "./query-keys";
import { listCompleteFinanceHistory } from "../service";
import { buildCashflow } from "../lib/cashflow";
import type { FinanceScope } from "../types";

export function useFinanceCashflow(scope: FinanceScope, start: string, end: string) {
  return useQuery({
    queryKey: [...FINANCE_KEYS.cashflow(scope), start, end],
    queryFn: async ({ signal }) => buildCashflow(await listCompleteFinanceHistory(createClient(), scope.orgId, signal), start, end),
    staleTime: STALE.MINUTE, gcTime: STALE.DEFAULT, retry: false,
  });
}
