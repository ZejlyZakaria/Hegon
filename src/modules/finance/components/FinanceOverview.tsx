"use client";

import { useState, type ReactNode } from "react";
import { Banknote, Landmark, Wallet } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Panel } from "@/shared/components/ui/panel";
import { TabNav } from "@/shared/components/ui/tab-nav";
import { useMounted } from "@/shared/hooks/useMounted";
import { useOrgStore } from "@/shared/stores/useOrgStore";
import { useFinanceAccounts } from "../hooks/useFinanceAccounts";
import { formatBalance } from "../lib/account-values";
import type { FinanceAccount, FinanceScope } from "../types";
import { AddAccountDialog } from "./AddAccountDialog";
import { AddTransactionDialog, TransactionHistory } from "./FinanceTransactions";

type FinanceTab = "overview" | "transactions" | "accounts";
const tabs = [
  { key: "overview", label: "Overview" },
  { key: "transactions", label: "Transactions" },
  { key: "accounts", label: "Accounts" },
] as const;

function FinanceFrame({ tab, onTabChange, action, children }: {
  tab: FinanceTab; onTabChange?: (tab: FinanceTab) => void; action?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border-subtle px-4 sm:px-6">
        <div className="min-w-0 flex-1">
          <TabNav
            accent="var(--color-accent-finance)"
            activeColor="var(--color-text-primary)"
            activeKey={tab}
            items={tabs.map((item) => ({ ...item, onClick: () => onTabChange?.(item.key) }))}
          />
        </div>
        {action && <div className="shrink-0 pb-1">{action}</div>}
      </div>
      <div className="space-y-5 px-4 py-4 sm:px-6 sm:py-6">{children}</div>
    </div>
  );
}

function BalanceSummary({ total, count }: { total?: bigint; count?: number }) {
  return (
    <dl className="min-w-0 self-start rounded-card border border-border-subtle bg-surface-1 p-5 sm:p-6">
      <dt className="text-sm font-medium text-text-secondary">Total Balance</dt>
      <dd className="mt-4 break-words text-[clamp(1.75rem,3vw,3rem)] font-semibold leading-tight tracking-tight tabular-nums text-text-primary">
        {total === undefined ? <span className="block h-12 w-36 rounded-control bg-surface-3 motion-safe:animate-pulse" /> : formatBalance(total)}
      </dd>
      <p className="mt-2 text-xs text-text-tertiary">Combined account balances · EUR</p>
      <div className="mt-6 flex items-center justify-between gap-4 border-t border-border-subtle pt-4">
        <dt className="text-sm text-text-secondary">Accounts tracked</dt>
        <dd className="text-sm font-medium tabular-nums text-text-primary">
          {count === undefined ? <span className="block h-5 w-6 rounded-control bg-surface-3 motion-safe:animate-pulse" /> : count}
        </dd>
      </div>
    </dl>
  );
}

function AccountsLoading() {
  return (
    <div aria-busy="true" aria-label="Loading accounts" className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <BalanceSummary />
      <Panel title="Accounts">
        <div aria-hidden="true" className="grid gap-3 md:grid-cols-2">
          {[0, 1].map((row) => <div key={row} className="h-36 rounded-control bg-surface-2 motion-safe:animate-pulse" />)}
        </div>
      </Panel>
    </div>
  );
}

export function FinanceLoading() {
  return <FinanceFrame tab="overview"><AccountsLoading /></FinanceFrame>;
}

function AccountsList({ accounts }: { accounts: FinanceAccount[] }) {
  return (
    <Panel title="Accounts">
      {accounts.length === 0 ? (
        <div className="flex flex-col items-center px-4 py-9 text-center sm:py-11">
          <span className="mb-3 grid size-11 place-items-center rounded-tile border border-border-subtle bg-surface-2 text-text-secondary">
            <Wallet className="size-5" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium text-text-primary">No accounts yet</p>
          <p className="mt-1 text-sm text-text-secondary">Add a bank or cash account to start tracking its balance.</p>
        </div>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {accounts.map((account) => {
            const Icon = account.kind === "bank" ? Landmark : Banknote;
            return (
              <li key={account.id} className="flex min-w-0 flex-col gap-5 rounded-card border border-border-subtle bg-surface-1 p-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className={"grid size-10 shrink-0 place-items-center rounded-tile " + (account.kind === "bank" ? "bg-sky-400/10 text-sky-300" : "bg-emerald-400/10 text-emerald-300")}>
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-text-primary">{account.name}</p>
                    <p className="text-xs text-text-secondary">{account.kind === "bank" ? "Bank" : "Cash"}{account.archived_at ? " · Archived" : ""}</p>
                  </div>
                </div>
                <span className="break-all text-xl font-medium tracking-tight tabular-nums text-text-primary">
                  {formatBalance(BigInt(account.balance_minor))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function ScopedOverview({ scope, seed, canCreate }: { scope: FinanceScope; seed?: FinanceAccount[]; canCreate: boolean }) {
  const [tab, setTab] = useState<FinanceTab>("overview");
  const query = useFinanceAccounts(scope, seed);
  const accounts = query.data;

  const action = canCreate && accounts
    ? tab === "accounts"
      ? <AddAccountDialog scope={scope} />
      : <AddTransactionDialog scope={scope} accounts={accounts} />
    : undefined;

  return (
    <FinanceFrame tab={tab} onTabChange={setTab} action={action}>
      {query.isPending && <AccountsLoading />}
      {query.isError && (
        <Panel title={accounts ? "Balances couldn’t refresh" : "Accounts couldn’t load"}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-sm text-text-secondary">
              {accounts ? "Showing the last balances loaded for this workspace." : "Try loading your accounts again."}
            </p>
            <Button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>Try again</Button>
          </div>
        </Panel>
      )}
      {accounts && tab === "overview" && (
        <>
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <BalanceSummary count={accounts.length} total={accounts.reduce((sum, account) => sum + BigInt(account.balance_minor), BigInt(0))} />
            <AccountsList accounts={accounts} />
          </div>
          <TransactionHistory scope={scope} accounts={accounts} compact />
        </>
      )}
      {accounts && tab === "transactions" && <TransactionHistory scope={scope} accounts={accounts} canEdit={canCreate} />}
      {accounts && tab === "accounts" && <AccountsList accounts={accounts} />}
    </FinanceFrame>
  );
}

export function FinanceOverview({ userId, orgIds, canCreate, seed }: {
  userId: string; orgIds: string[]; canCreate: boolean; seed?: FinanceAccount[];
}) {
  const activeOrg = useOrgStore((state) => state.orgId);
  const mounted = useMounted();
  if (orgIds.length === 0) {
    return <FinanceFrame tab="overview"><Panel title="No workspace available"><p className="text-sm text-text-secondary">You need a workspace to track accounts.</p></Panel></FinanceFrame>;
  }
  if (!mounted && orgIds.length > 1) return <FinanceLoading />;
  const orgId = activeOrg && orgIds.includes(activeOrg) ? activeOrg : orgIds[0];
  return <ScopedOverview key={orgId} scope={{ userId, orgId }} canCreate={canCreate} seed={orgIds.length === 1 ? seed : undefined} />;
}
