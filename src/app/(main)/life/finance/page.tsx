import { cache } from "react";
import { redirect } from "next/navigation";
import { createServerClient } from "@/infrastructure/supabase/server";
import { FinanceOverview } from "@/modules/finance/components/FinanceOverview";
import { getFinanceContext, listFinanceAccounts } from "@/modules/finance/service";

const loadFinance = cache(async () => {
  const db = await createServerClient();
  const { data } = await db.auth.getClaims();
  const userId = data?.claims.sub;
  if (!userId) redirect("/auth");
  const { orgIds, canCreate } = await getFinanceContext(db, userId);
  // The chosen workspace lives in the client store for users with multiple memberships.
  const seed = orgIds.length === 1
    ? await listFinanceAccounts(db, orgIds[0]).catch(() => undefined)
    : undefined;
  const demoCategories = process.env.NODE_ENV === "development"
    && process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:55321"
    && data.claims.email === "finance-demo-v1@hegon-local.invalid";
  return { userId, orgIds, canCreate, seed, demoCategories };
});

export default async function FinancePage() {
  return <FinanceOverview {...await loadFinance()} />;
}
