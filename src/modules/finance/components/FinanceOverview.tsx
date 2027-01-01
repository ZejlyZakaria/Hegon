"use client";

import { useState, type ReactNode } from "react";
import { CalendarDays, Layers3, Banknote, Landmark, Wallet } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Panel } from "@/shared/components/ui/panel";
import { TabNav } from "@/shared/components/ui/tab-nav";
import { useMounted } from "@/shared/hooks/useMounted";
import { useOrgStore } from "@/shared/stores/useOrgStore";
import { useFinanceAccounts } from "../hooks/useFinanceAccounts";
import { formatBalance } from "../lib/account-values";
import type { FinanceAccount, FinanceScope } from "../types";
import { useFinanceCashflow } from "../hooks/useFinanceCashflow";
import { completedMonthWindow } from "../lib/cashflow";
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
      <header className="px-4 pt-5 sm:px-6 sm:pt-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-widest text-accent-finance">Your money, in focus</p>
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary sm:text-3xl">Finance Overview</h1>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
        <div className="mt-5 border-b border-border-subtle">
          <TabNav accent="var(--color-accent-finance)" activeColor="var(--color-text-primary)"
            activeKey={tab} items={tabs.map((item) => ({ ...item, onClick: () => onTabChange?.(item.key) }))} />
        </div>
      </header>
      <div className="space-y-5 px-4 py-5 sm:px-6 sm:py-6">{children}</div>
    </div>
  );
}

export function BalanceSummary({ total, count }: { total?: bigint; count?: number }) {
  return <Panel title="Total Balance" className="min-w-0 h-full" contentClassName="flex flex-col gap-4">
    <dl>
      <dt className="sr-only">Combined account balances in EUR</dt>
      <dd className="break-words text-[clamp(1.5rem,2.5vw,2.25rem)] font-semibold leading-tight tracking-tight tabular-nums text-text-primary [overflow-wrap:anywhere]">
        {total === undefined ? <span className="block h-10 w-36 rounded-control bg-surface-3 motion-safe:animate-pulse" /> : formatBalance(total)}
      </dd>
    </dl>
    <p className="text-xs leading-relaxed text-text-secondary">Real balances across {count ?? "your"} accounts. Includes archived accounts.</p>
    <details className="border-t border-border-subtle pt-3 text-xs text-text-tertiary">
      <summary className="cursor-pointer rounded-control focus-visible:outline-2 focus-visible:outline-accent-finance">Planning metrics</summary>
      <p className="mt-2">Reserved: Not available yet</p><p className="mt-1">Safe to Spend: Not available yet</p>
    </details>
  </Panel>;
}

function FinancialSummary({ scope, accounts }: { scope: FinanceScope; accounts: FinanceAccount[] }) {
  const { start, end } = completedMonthWindow();
  const query = useFinanceCashflow(scope, start, end);
  const net = query.data?.reduce((sum,m)=>sum+m.income-m.expenses,BigInt(0));
  return <Panel title="Financial Summary" className="min-w-0 h-full">
    <dl className="space-y-4">
      <div><dt className="text-xs text-text-secondary">Net cashflow</dt><dd className="mt-2 break-all text-2xl font-semibold tracking-tight tabular-nums text-text-primary">{net===undefined?"Unavailable":formatBalance(net)}</dd></div>
      <p className="text-xs leading-relaxed text-text-tertiary">Income minus expenses across the last six completed months.</p>
      <div className="flex items-center justify-between border-t border-border-subtle pt-3"><dt className="text-xs text-text-secondary">Accounts tracked</dt><dd className="text-sm font-medium tabular-nums text-text-primary">{accounts.length}</dd></div>
    </dl>
  </Panel>;
}

function AccountsLoading() {
  return (
    <div aria-busy="true" aria-label="Loading accounts" className="grid items-start gap-5 sm:grid-cols-2 xl:grid-cols-10">
      <div className="xl:col-span-3"><BalanceSummary /></div>
      <Panel title="Financial Summary" className="xl:col-span-2"><div className="h-28 rounded-control bg-surface-2 motion-safe:animate-pulse" /></Panel>
      <Panel title="Cashflow" className="sm:col-span-2 xl:col-span-5">
        <div aria-hidden="true" className="divide-y divide-border-subtle">
          {[0, 1].map((row) => <div key={row} className="my-3 h-16 rounded-control bg-surface-2 motion-safe:animate-pulse" />)}
        </div>
      </Panel>
    </div>
  );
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
              <li key={account.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-3.5 first:pt-1 last:pb-1">
                <div className="flex min-w-0 flex-1 basis-36 items-center gap-3">
                  <span className={"grid size-10 shrink-0 place-items-center rounded-tile " + (account.kind === "bank" ? "bg-sky-400/10 text-sky-300" : "bg-emerald-400/10 text-emerald-300")}>
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-text-primary">{account.name}</p>
                    <p className="text-xs text-text-secondary">{account.kind === "bank" ? "Bank" : "Cash"}{account.archived_at ? " · Archived" : ""}</p>
                  </div>
                </div>
                <span className="ml-auto min-w-0 max-w-full break-all text-right text-base font-medium tracking-tight tabular-nums text-text-primary">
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

export function PendingSection({ title, icon }: { title: string; icon: 'envelopes' | 'upcoming' }) {
  const Icon = icon === 'envelopes' ? Layers3 : CalendarDays;
  return (
    <Panel title={title}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-text-tertiary" aria-hidden="true" />

        <p className="mt-2 text-xs leading-relaxed text-text-tertiary">{icon === 'envelopes' ? 'Budget planning is not available yet.' : 'Planned payments are not available yet.'}</p>
        <span className="sr-only">Not available yet</span>
      </div>
    </Panel>
  );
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
          <div className="grid items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-10">
            <div className="min-w-0 xl:col-span-3"><BalanceSummary count={accounts.length} total={accounts.reduce((sum, account) => sum + BigInt(account.balance_minor), BigInt(0))} /></div>
            <div className="min-w-0 xl:col-span-2"><FinancialSummary scope={scope} accounts={accounts} /></div>
            <div className="min-w-0 sm:col-span-2 xl:col-span-5"><CashflowPanel scope={scope} /></div>
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <div className="min-w-0 space-y-4">
              <AccountsList accounts={accounts} />
              <div className="grid grid-cols-2 gap-3">
                <PendingSection title="Envelopes" icon="envelopes" />
                <PendingSection title="Upcoming" icon="upcoming" />
              </div>
            </div>
            <div className="min-w-0"><TransactionHistory scope={scope} accounts={accounts} compact demoCategories={demoCategories} onViewAll={()=>setTab("transactions")} /></div>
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
