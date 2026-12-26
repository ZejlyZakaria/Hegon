"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/infrastructure/supabase/client";
import { STALE } from "@/shared/lib/stale";
import { createFinanceAccount, listFinanceAccounts } from "../service";
import type { AccountInput, FinanceAccount, FinanceScope } from "../types";

import { FINANCE_KEYS } from "./query-keys";

export function useFinanceAccounts(scope: FinanceScope, seed?: FinanceAccount[]) {
  return useQuery({
    queryKey: FINANCE_KEYS.accounts(scope),
    queryFn: ({ signal }) => listFinanceAccounts(createClient(), scope.orgId, signal),
    initialData: seed,
    staleTime: STALE.HALF_MINUTE,
    gcTime: STALE.TEN_MINUTES,
    retry: false,
  });
}

export function useCreateFinanceAccount(scope: FinanceScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, key }: { input: AccountInput; key: string }) =>
      createFinanceAccount(createClient(), scope.orgId, key, input),
    retry: false,
    onSuccess: async () => {
      // A refresh failure must not turn a confirmed creation into a failed save.
      await queryClient.invalidateQueries({ queryKey: FINANCE_KEYS.accounts(scope), exact: true }).catch(() => undefined);
    },
  });
}
