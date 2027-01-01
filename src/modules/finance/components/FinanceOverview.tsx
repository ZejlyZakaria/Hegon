"use client";

import { useState, type ReactNode } from "react";
import { CalendarDays, Layers3, Banknote, Landmark, Wallet } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Panel } from "@/shared/components/ui/panel";
import { TabNav } from "@/shared/components/ui/tab-nav";
import { useMounted } from "@/shared/hooks/useMounted";
import { useOrgStore } from "@/shared/stores/useOrgStore";
import { useFinanceAccounts } from "../hooks/useFinanceAccounts";
import { formatBalanceTrailing } from "../lib/overview-presentation";
import { formatBalance } from "../lib/account-values";
import type { FinanceAccount, FinanceScope } from "../types";
import { CashflowPanel } from "./CashflowPanel";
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
        <nav aria-label="Finance" className="min-w-0 flex-1">
          <TabNav accent="var(--color-accent-finance)" activeColor="var(--color-text-primary)"
            className="[&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-inset [&_button:focus-visible]:ring-(--color-accent-finance)"
            activeKey={tab} items={tabs.map((item) => ({ ...item, onClick: () => onTabChange?.(item.key) }))} />
        </nav>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="space-y-4 p-4 sm:p-6">{children}</div>
    </div>
  );
}

export function BalanceSummary({ total, count }: { total?: bigint; count?: number }) {
  return (
    <section aria-label="Total Balance" className="min-w-0 rounded-card p-4 text-surface-0 sm:p-5" style={{ backgroundColor: "var(--color-accent-finance)" }}>
      <h2 className="text-label">Total Balance</h2>
      <dl className="mt-3">
        <dt className="sr-only">Combined account balances in EUR</dt>
        <dd className="text-3xl font-semibold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere]">
          {total === undefined ? <span className="block h-9 w-36 rounded-control bg-surface-0/10 motion-safe:animate-pulse" /> : formatBalanceTrailing(total)}
        </dd>
      </dl>
      <p className="mt-4 flex items-center gap-2 text-label">
        <Wallet className="size-4 shrink-0" aria-hidden="true" />
        {count === undefined ? <span className="block h-4 w-16 rounded-control bg-surface-0/10 motion-safe:animate-pulse" /> : <span>{count} {count === 1 ? "account" : "accounts"}</span>}
        <span className="ml-auto text-label">EUR</span>
      </p>
    </section>
  );
}

function AccountsLoading() {
  return <div aria-busy="true" aria-label="Loading finance" className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
    <div className="contents lg:block lg:space-y-4"><div className="order-1"><BalanceSummary /></div><Panel title="Accounts" className="order-3"><div className="space-y-3" aria-hidden="true">{[0,1,2].map(row=><div key={row} className="h-12 rounded-control bg-surface-2 motion-safe:animate-pulse" />)}</div></Panel></div>
    <div className="contents lg:block lg:space-y-4">{["Cashflow","Recent Activity"].map((title,index)=><Panel key={title} title={title} className={index === 0 ? "order-2" : "order-4"}><div className="h-40 rounded-control bg-surface-2 motion-safe:animate-pulse" aria-hidden="true" /></Panel>)}</div>
  </div>;
}

export function FinanceLoading() {
  return <FinanceFrame tab="overview"><AccountsLoading /></FinanceFrame>;
}

export function AccountsList({ accounts }: { accounts: FinanceAccount[] }) {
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
        <ul className="divide-y divide-border-subtle">
          {accounts.map((account) => {
            const Icon = account.kind === "bank" ? Landmark : Banknote;
            return (
              <li key={account.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-1 last:pb-1">
                <div className="flex min-w-0 flex-1 basis-36 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-tile bg-surface-2 text-text-secondary">
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="break-words text-body text-text-primary">{account.name}</p>
                    <p className="text-label text-text-secondary">{account.kind === "bank" ? "Bank" : "Cash"}{account.archived_at ? " · Archived" : ""}</p>
                  </div>
                </div>
                <span className="ml-auto min-w-0 max-w-full break-all text-right text-body font-semibold tabular-nums text-text-primary">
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

export function PendingSection({ title, icon }: { title: string; icon: "envelopes" | "upcoming" }) {
  const Icon = icon === "envelopes" ? Layers3 : CalendarDays;
  return <div className="flex items-center gap-2 py-1 text-label text-text-secondary"><Icon className="size-4 shrink-0" aria-hidden="true" /><span>{title}</span><span className="ml-auto text-micro text-text-tertiary">Not available yet</span></div>;
}

function ScopedOverview({ scope, seed, canCreate, demoCategories }: { scope: FinanceScope; seed?: FinanceAccount[]; canCreate: boolean; demoCategories: boolean }) {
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
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
            <div className="contents lg:block lg:space-y-4">
              <div className="order-1 min-w-0"><BalanceSummary count={accounts.length} total={accounts.reduce((sum, account) => sum + BigInt(account.balance_minor), BigInt(0))} /></div>
              <div className="order-3 min-w-0"><AccountsList accounts={accounts} /></div>
              <details className="order-5 rounded-control p-1 text-label text-text-secondary">
                <summary className="cursor-pointer rounded-control focus-visible:outline-2 focus-visible:outline-(--color-accent-finance)">Planning tools</summary>
                <div className="mt-2 space-y-1"><PendingSection title="Envelopes" icon="envelopes" /><PendingSection title="Upcoming" icon="upcoming" /><p className="text-micro text-text-tertiary">Reserved and Safe to Spend are not available yet.</p></div>
              </details>
            </div>
            <div className="contents lg:block lg:space-y-4">
              <div className="order-2 min-w-0"><CashflowPanel scope={scope} /></div>
              <div className="order-4 min-w-0"><TransactionHistory scope={scope} accounts={accounts} compact demoCategories={demoCategories} onViewAll={() => setTab("transactions")} /></div>
            </div>
          </div>
        </>
      )}
      {accounts && tab === "transactions" && <TransactionHistory scope={scope} accounts={accounts} canEdit={canCreate} demoCategories={demoCategories} />}
      {accounts && tab === "accounts" && <AccountsList accounts={accounts} />}
    </FinanceFrame>
  );
}

export function FinanceOverview({ userId, orgIds, canCreate, seed, demoCategories = false }: {
  userId: string; orgIds: string[]; canCreate: boolean; seed?: FinanceAccount[]; demoCategories?: boolean;
}) {
  const activeOrg = useOrgStore((state) => state.orgId);
  const mounted = useMounted();
  if (orgIds.length === 0) {
    return <FinanceFrame tab="overview"><Panel title="No workspace available"><p className="text-sm text-text-secondary">You need a workspace to track accounts.</p></Panel></FinanceFrame>;
  }
  if (!mounted && orgIds.length > 1) return <FinanceLoading />;
  const orgId = activeOrg && orgIds.includes(activeOrg) ? activeOrg : orgIds[0];
  return <ScopedOverview key={orgId} scope={{ userId, orgId }} canCreate={canCreate} demoCategories={demoCategories} seed={orgIds.length === 1 ? seed : undefined} />;
}
