"use client";

import { useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Plus, RotateCcw } from "lucide-react";
import { z } from "zod";
import { createClient } from "@/infrastructure/supabase/client";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Panel } from "@/shared/components/ui/panel";
import { toast } from "@/shared/utils/toast";
import { formatBalance } from "../lib/account-values";
import { FINANCE_KEYS } from "../hooks/query-keys";
import { FINANCE_HISTORY_PAGE_SIZE, listFinanceTransactions } from "../service";
import { demoCategory } from "../lib/demo-categories";
import { recentSelection } from "../lib/overview-presentation";
import { CategoryIcon, FINANCE_CATEGORIES } from "./CategoryIcon";
import type { FinanceAccount, FinanceScope, FinanceCursor, FinanceTransaction } from "../types";

const pageSize = FINANCE_HISTORY_PAGE_SIZE;
const historyDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
type HistoryRow = FinanceTransaction;
type Cursor = FinanceCursor;
type EntryKind = "income" | "expense" | "transfer";
type Draft = { kind: EntryKind; accountId: string; destinationId: string; amount: string; date: string; memo: string };
type EntryInput = { kind: EntryKind; accountId: string; destinationId: string | null; amountMinor: string; date: string; memo: string };

function todayParis() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
}

function validateEntry(draft: Draft, accounts: FinanceAccount[]): EntryInput {
  const account = accounts.find((item) => item.id === draft.accountId && !item.archived_at);
  if (!account) throw new Error("Choose an active source account.");
  const destination = draft.kind === "transfer" ? accounts.find((item) => item.id === draft.destinationId && !item.archived_at) : undefined;
  if (draft.kind === "transfer" && (!destination || destination.id === account.id)) {
    throw new Error("Choose a different active destination account.");
  }
  const match = /^(\d{1,17})(?:[.,](\d{1,2}))?$/.exec(draft.amount.trim());
  if (!match) throw new Error("Enter a positive amount with up to two decimal places.");
  const amount = BigInt(match[1] + (match[2] ?? "").padEnd(2, "0"));
  if (amount <= BigInt(0) || amount > BigInt("9223372036854775807")) throw new Error("Amount is outside the supported range.");
  const parsedDate = new Date(draft.date + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || !Number.isFinite(parsedDate.getTime())
    || parsedDate.toISOString().slice(0, 10) !== draft.date || draft.date > todayParis()) {
    throw new Error("Choose a valid date that is not in the future.");
  }
  if (draft.date < account.opened_on || (destination && draft.date < destination.opened_on)) {
    throw new Error("The transaction cannot precede the account opening date.");
  }
  const memo = draft.memo.trim();
  if ([...memo].length > 500) throw new Error("Note must be 500 characters or fewer.");
  return { kind: draft.kind, accountId: account.id, destinationId: destination?.id ?? null, amountMinor: amount.toString(), date: draft.date, memo };
}

function useTransactionHistory(scope: FinanceScope) {
  return useInfiniteQuery({
    queryKey: FINANCE_KEYS.history(scope),
    queryFn: ({ pageParam, signal }) => listFinanceTransactions(createClient(), scope.orgId, pageParam, signal),
    initialPageParam: null as Cursor,
    getNextPageParam: (lastPage): Cursor | undefined => lastPage.length === pageSize
      ? { created_at: lastPage[lastPage.length - 1].created_at, id: lastPage[lastPage.length - 1].id }
      : undefined,
    retry: false,
  });
}

function useRecordTransaction(scope: FinanceScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ input, key }: { input: EntryInput; key: string }) => {
      const { data, error } = await createClient().rpc("finance_record_transaction", {
        p_org_id: scope.orgId,
        p_operation_key: key,
        p_kind: input.kind,
        p_account_id: input.accountId,
        p_destination_account_id: input.destinationId,
        p_amount_minor: input.amountMinor,
        p_effective_on: input.date,
        p_memo: input.memo,
      });
      if (error) throw error;
      const result = z.object({ operation_id: z.uuid() }).safeParse(data);
      if (!result.success) throw new Error("The transaction response could not be confirmed.");
      return result.data;
    },
    retry: false,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: FINANCE_KEYS.accounts(scope), exact: true }),
        queryClient.invalidateQueries({ queryKey: FINANCE_KEYS.history(scope), exact: true }),
        queryClient.invalidateQueries({ queryKey: FINANCE_KEYS.cashflow(scope) }),
      ]).catch(() => undefined);
    },
  });
}

function errorMessage(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "42501") return "You don't have permission to record transactions in this workspace.";
  if (code === "23505") return "This request conflicts with an earlier one. Check the history before retrying.";
  return "The transaction couldn't be confirmed. You can retry with the same details.";
}

export function AddTransactionDialog({ scope, accounts }: { scope: FinanceScope; accounts: FinanceAccount[] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<Draft>({ kind: "expense", accountId: "", destinationId: "", amount: "", date: todayParis(), memo: "" });
  const mutation = useRecordTransaction(scope);
  const pending = useRef(false);
  const attempts = useRef(new Map<string, string>());
  const activeAccounts = accounts.filter((account) => !account.archived_at);
  const optionsClass = "h-9 w-full rounded-control border border-border-default bg-surface-2 px-3 text-sm text-text-primary";

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    let input: EntryInput;
    try {
      input = validateEntry(draft, activeAccounts);
    } catch (reason) {
      setError((reason as Error).message);
      return;
    }
    pending.current = true;
    setError(undefined);
    const fingerprint = JSON.stringify(input);
    let key = attempts.current.get(fingerprint);
    if (!key) {
      key = crypto.randomUUID();
      attempts.current.set(fingerprint, key);
    }
    try {
      await mutation.mutateAsync({ input, key });
      attempts.current.delete(fingerprint);
      setDraft({ kind: draft.kind, accountId: draft.accountId, destinationId: "", amount: "", date: todayParis(), memo: "" });
      setOpen(false);
      toast.success("Transaction recorded");
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      pending.current = false;
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!pending.current) setOpen(next); }}>
      <DialogTrigger asChild>
        <Button type="button" variant="accent" className="size-9 px-0 text-surface-0 sm:w-auto sm:px-3" aria-label="New Transaction" style={{ "--btn-accent": "var(--color-accent-finance)", backgroundColor: "var(--color-accent-finance)" } as CSSProperties} disabled={activeAccounts.length === 0}>
          <Plus className="size-4" aria-hidden="true" /><span className="hidden sm:inline">New Transaction</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" showCloseButton={!mutation.isPending}>
        <DialogHeader className="text-left">
          <DialogTitle>New Transaction</DialogTitle>
          <DialogDescription>Record an income, expense or transfer in EUR.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} aria-busy={mutation.isPending} aria-describedby={error ? id + "-error" : undefined} className="space-y-4">
          <fieldset disabled={mutation.isPending} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={id + "-kind"}>Type</Label>
              <select id={id + "-kind"} className={optionsClass} value={draft.kind}
                onChange={(e) => update("kind", e.target.value as EntryKind)}>
                <option value="expense">Expense</option><option value="income">Income</option><option value="transfer">Transfer</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id + "-account"}>{draft.kind === "transfer" ? "From account" : "Account"}</Label>
              <select id={id + "-account"} required className={optionsClass} value={draft.accountId}
                onChange={(e) => update("accountId", e.target.value)}>
                <option value="">Select account</option>
                {activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
              </select>
            </div>
            {draft.kind === "transfer" && (
              <div className="space-y-1.5">
                <Label htmlFor={id + "-destination"}>To account</Label>
                <select id={id + "-destination"} required className={optionsClass} value={draft.destinationId}
                  onChange={(e) => update("destinationId", e.target.value)}>
                  <option value="">Select destination</option>
                  {activeAccounts.filter((account) => account.id !== draft.accountId).map((account) =>
                    <option key={account.id} value={account.id}>{account.name}</option>)}
                </select>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={id + "-amount"}>Amount (EUR)</Label>
                <Input id={id + "-amount"} required inputMode="decimal" placeholder="0.00" maxLength={21}
                  value={draft.amount} onChange={(e) => update("amount", e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id + "-date"}>Date</Label>
                <Input id={id + "-date"} type="date" required max={todayParis()} value={draft.date}
                  onChange={(e) => update("date", e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id + "-memo"}>Note (optional)</Label>
              <Input id={id + "-memo"} maxLength={500} placeholder="What was this for?"
                value={draft.memo} onChange={(e) => update("memo", e.target.value)} />
            </div>
          </fieldset>
          {error && <p role="alert" id={id + "-error"} className="text-sm text-text-primary">{error}</p>}
          <DialogFooter>
            <Button type="button" disabled={mutation.isPending} onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contrast" disabled={mutation.isPending}>
              {mutation.isPending ? "Saving…" : "Save Transaction"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}


type ChangeMode = "cancel" | "correct";
type OperationChange = { mode: ChangeMode; operationId: string; key: string; input?: EntryInput };

function useChangeOperation(scope: FinanceScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ mode, operationId, key, input }: OperationChange) => {
      const { data, error } = mode === "cancel"
        ? await createClient().rpc("finance_cancel_operation", {
          p_org_id: scope.orgId, p_operation_id: operationId, p_operation_key: key,
        })
        : await createClient().rpc("finance_correct_operation", {
          p_org_id: scope.orgId, p_operation_id: operationId, p_operation_key: key,
          p_kind: input!.kind, p_account_id: input!.accountId,
          p_destination_account_id: input!.destinationId, p_amount_minor: input!.amountMinor,
          p_effective_on: input!.date, p_memo: input!.memo,
        });
      if (error) throw error;
      const shape = mode === "cancel"
        ? z.object({ reversal_operation_id: z.uuid(), reverses_operation_id: z.uuid() })
        : z.object({ operation_id: z.uuid(), reversal_operation_id: z.uuid(), corrects_operation_id: z.uuid() });
      if (!shape.safeParse(data).success) throw new Error("The operation response could not be confirmed.");
    },
    retry: false,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: FINANCE_KEYS.accounts(scope), exact: true }),
        queryClient.invalidateQueries({ queryKey: FINANCE_KEYS.history(scope), exact: true }),
        queryClient.invalidateQueries({ queryKey: FINANCE_KEYS.cashflow(scope) }),
      ]);
    },
  });
}

function amountAsEuros(minor: string) {
  const value = BigInt(minor);
  const abs = value < BigInt(0) ? -value : value;
  return (abs / BigInt(100)).toString() + "." + (abs % BigInt(100)).toString().padStart(2, "0");
}

function OperationActions({ scope, accounts, row, transferDestination }: {
  scope: FinanceScope; accounts: FinanceAccount[]; row: HistoryRow; transferDestination?: string;
}) {
  const id = useId();
  const [mode, setMode] = useState<ChangeMode | null>(null);
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<Draft>({
    kind: row.kind as EntryKind, accountId: row.account_id,
    destinationId: transferDestination ?? "", amount: amountAsEuros(row.amount_minor),
    date: row.effective_on, memo: row.memo,
  });
  const pending = useRef(false);
  const attempts = useRef(new Map<string, string>());
  const mutation = useChangeOperation(scope);
  const activeAccounts = accounts.filter((account) => !account.archived_at);
  const optionsClass = "h-9 w-full rounded-control border border-border-default bg-surface-2 px-3 text-sm text-text-primary";

  function open(next: ChangeMode) {
    setDraft({
      kind: row.kind as EntryKind, accountId: row.account_id,
      destinationId: transferDestination ?? "", amount: amountAsEuros(row.amount_minor),
      date: row.effective_on, memo: row.memo,
    });
    setError(undefined);
    setMode(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !row.operation_id || !mode) return;
    let input: EntryInput | undefined;
    try {
      if (mode === "correct") input = validateEntry(draft, activeAccounts);
    } catch (reason) {
      setError((reason as Error).message);
      return;
    }
    const fingerprint = JSON.stringify({ mode, operationId: row.operation_id, input });
    const key = attempts.current.get(fingerprint) ?? crypto.randomUUID();
    attempts.current.set(fingerprint, key);
    pending.current = true;
    setError(undefined);
    try {
      await mutation.mutateAsync({ mode, operationId: row.operation_id, key, input });
      attempts.current.delete(fingerprint);
      setMode(null);
      toast.success(mode === "cancel" ? "Transaction cancelled" : "Transaction corrected");
    } catch (reason) {
      const code = reason && typeof reason === "object" && "code" in reason ? reason.code : null;
      setError(code === "55000"
        ? "This transaction is already reversed or an account is archived. Refresh the history."
        : errorMessage(reason));
    } finally {
      pending.current = false;
    }
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="subtle" size="xs" onClick={() => open("correct")}>Correct</Button>
        <Button type="button" variant="subtle" size="xs" onClick={() => open("cancel")}>Cancel</Button>
      </div>
      <Dialog open={mode !== null} onOpenChange={(next) => { if (!next && !pending.current) setMode(null); }}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" showCloseButton={!mutation.isPending}>
          <DialogHeader className="text-left">
            <DialogTitle>{mode === "cancel" ? "Cancel transaction?" : "Correct transaction"}</DialogTitle>
            <DialogDescription>
              {mode === "cancel"
                ? "This creates a reversing entry. The original transaction stays in your history."
                : "The original entry remains in your history. A reversal and replacement will be recorded together."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} aria-busy={mutation.isPending} aria-describedby={error ? id + "-error" : undefined} className="space-y-4">
            {mode === "correct" && (
              <fieldset disabled={mutation.isPending} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor={id + "-kind"}>Type</Label>
                  <select id={id + "-kind"} className={optionsClass} value={draft.kind}
                    onChange={(e) => setDraft((d) => ({ ...d, kind: e.target.value as EntryKind, destinationId: "" }))}>
                    <option value="expense">Expense</option><option value="income">Income</option><option value="transfer">Transfer</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={id + "-account"}>{draft.kind === "transfer" ? "From account" : "Account"}</Label>
                  <select id={id + "-account"} required className={optionsClass} value={draft.accountId}
                    onChange={(e) => setDraft((d) => ({ ...d, accountId: e.target.value, destinationId: "" }))}>
                    <option value="">Select account</option>
                    {activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                  </select>
                </div>
                {draft.kind === "transfer" && (
                  <div className="space-y-1.5">
                    <Label htmlFor={id + "-destination"}>To account</Label>
                    <select id={id + "-destination"} required className={optionsClass} value={draft.destinationId}
                      onChange={(e) => setDraft((d) => ({ ...d, destinationId: e.target.value }))}>
                      <option value="">Select destination</option>
                      {activeAccounts.filter((a) => a.id !== draft.accountId).map((a) =>
                        <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={id + "-amount"}>Amount (EUR)</Label>
                    <Input id={id + "-amount"} required inputMode="decimal" value={draft.amount}
                      onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={id + "-date"}>Date</Label>
                    <Input id={id + "-date"} type="date" required max={todayParis()} value={draft.date}
                      onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={id + "-memo"}>Note (optional)</Label>
                  <Input id={id + "-memo"} maxLength={500} value={draft.memo}
                    onChange={(e) => setDraft((d) => ({ ...d, memo: e.target.value }))} />
                </div>
              </fieldset>
            )}
            {error && <p role="alert" id={id + "-error"} className="text-sm text-text-primary">{error}</p>}
            <DialogFooter>
              <Button type="button" disabled={mutation.isPending} onClick={() => setMode(null)}>Keep transaction</Button>
              <Button type="submit" variant="contrast" disabled={mutation.isPending}>
                {mutation.isPending ? "Saving…" : mode === "cancel" ? "Confirm cancellation" : "Save correction"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function TransactionHistory({ scope, accounts, compact = false, canEdit = false, demoCategories = false, onViewAll }: {
  scope: FinanceScope; accounts: FinanceAccount[]; compact?: boolean; canEdit?: boolean; demoCategories?: boolean; onViewAll?: () => void;
}) {
  const query = useTransactionHistory(scope);
  const rows = query.data?.pages.flat() ?? [];
  const [daily, setDaily] = useState(true);
  const visible = compact ? recentSelection(rows, daily) : rows;
  const reversedOperations = new Set(rows.map((row) => row.reverses_operation_id).filter((id): id is string => Boolean(id)));
  const seenOperations = new Set<string>();
  const transferSources = new Map(rows.filter((row) => row.kind === "transfer" && BigInt(row.amount_minor) < BigInt(0) && row.operation_id).map((row) => [row.operation_id!, row.account_id]));
  const transferDestinations = new Map(rows.filter((row) => row.kind === "transfer" && BigInt(row.amount_minor) > BigInt(0) && row.operation_id).map((row) => [row.operation_id!, row.account_id]));
  const accountsById = new Map(accounts.map((account) => [account.id, account.name]));
  const icons = { opening: Plus, income: ArrowDownLeft, expense: ArrowUpRight, transfer: ArrowLeftRight, reversal: RotateCcw };
  const title = compact ? "Recent Activity" : "Transactions";

  return (
    <Panel title={title} subtitle={compact ? (daily ? "Recently recorded income and expenses" : "Latest recorded movements, all types") : "Entries are immutable; changes are recorded as new operations."}
      actions={compact && onViewAll ? <Button type="button" variant="subtle" size="sm" className="text-label" onClick={onViewAll}>View all<ArrowUpRight className="size-4" aria-hidden="true" /></Button> : undefined}>
      {compact && <div className="mb-2 flex gap-1" role="group" aria-label="Recent activity selection">{[{label:"Daily activity",value:true},{label:"All movements",value:false}].map(item=><button type="button" key={item.label} aria-pressed={daily===item.value} onClick={()=>setDaily(item.value)} className={"rounded-control px-3 py-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-(--color-accent-finance) "+(daily===item.value?"bg-surface-3 text-text-primary":"text-text-secondary hover:bg-surface-2")}>{item.label}</button>)}</div>}
      {demoCategories && <p className="mb-3 text-micro text-text-secondary">Demo categories are visual labels only, not saved categories.</p>}
      {query.isPending && <div role="status" className="py-10 text-center text-sm text-text-secondary">Loading transactions…</div>}
      {query.isError && (
        <div className="flex items-center justify-between gap-3 py-4">
          <p role="alert" className="text-sm text-text-secondary">Couldn’t load transactions.</p>
          <Button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>Retry</Button>
        </div>
      )}
      {query.isSuccess && visible.length === 0 && <p className="py-10 text-center text-sm text-text-secondary">{compact && daily ? "No income or expenses among the loaded movements. Try All movements or View all." : "No transactions yet."}</p>}
      {query.isSuccess && visible.length > 0 && (
        <ul className="divide-y divide-border-subtle">
          {visible.map((row) => {
            const Icon = icons[row.kind];
            const category = row.kind === "expense" ? demoCategory(row.memo, demoCategories) : null;
            const reversed = Boolean(row.operation_id && reversedOperations.has(row.operation_id));
            const categoryLabel = category ? FINANCE_CATEGORIES[category].label : "Uncategorized";
            const isPositive = BigInt(row.amount_minor) > BigInt(0);
            const isOriginal = row.kind === "income" || row.kind === "expense" || row.kind === "transfer";
            const isFirstLeg = !row.operation_id || !seenOperations.has(row.operation_id);
            if (row.operation_id) seenOperations.add(row.operation_id);
            const originId = row.kind === "transfer" ? transferSources.get(row.operation_id!) : row.account_id;
            const destinationId = row.kind === "transfer" ? transferDestinations.get(row.operation_id!) : undefined;
            const origin = accounts.find((a) => a.id === originId);
            const destination = destinationId ? accounts.find((a) => a.id === destinationId) : undefined;
            const canChange = canEdit && !compact && isOriginal && isFirstLeg && row.operation_id
              && !reversedOperations.has(row.operation_id) && origin && !origin.archived_at
              && (row.kind !== "transfer" || (destination && !destination.archived_at));
            const sourceRow = row.kind === "transfer" && originId !== row.account_id
              ? rows.find((entry) => entry.operation_id === row.operation_id && entry.account_id === originId) ?? row : row;
            return (
              <li key={row.id} className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,auto)] items-center gap-x-3 gap-y-2 rounded-control px-1 py-3 hover:bg-surface-2/50">
                {row.kind === "expense" ? <CategoryIcon category={category} size="compact" /> : (
                  <span className={"grid size-10 shrink-0 place-items-center rounded-control " + (row.kind === "income" ? "bg-surface-2 text-(--color-accent-finance)" : "bg-surface-2 text-text-secondary")}>
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p title={row.memo || undefined} className="truncate text-body text-text-primary">{row.memo || row.kind[0].toUpperCase() + row.kind.slice(1)}</p>
                  <p className="flex flex-wrap items-center gap-x-1 text-label text-text-secondary">
                    <span>{row.kind === "reversal" ? "Reversal" : row.kind === "transfer" ? "Transfer" : row.kind === "opening" ? "Opening balance" : row.kind === "income" ? "Income" : categoryLabel}{reversed ? " / Reversed" : ""}</span>
                    <span aria-hidden="true">/</span><span>{accountsById.get(row.account_id) ?? "Unknown account"}</span>
                    <span aria-hidden="true">/</span><time dateTime={row.effective_on}>{historyDate.format(new Date(row.effective_on + "T00:00:00Z"))}</time>
                  </p>
                </div>
                <span className={"max-w-[min(42vw,14rem)] break-all text-right text-body font-semibold tabular-nums " + (reversed ? "text-text-tertiary line-through" : row.kind === "reversal" ? "text-text-tertiary" : isPositive ? "text-(--color-accent-finance)" : "text-text-primary")}>
                  {isPositive ? "+" : ""}{formatBalance(BigInt(row.amount_minor))}
                </span>
                {canChange && <div className="col-span-3 flex justify-end"><OperationActions scope={scope} accounts={accounts} row={sourceRow} transferDestination={destinationId} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      {!compact && query.isSuccess && query.hasNextPage && (
        <div className="flex justify-center pt-4">
          <Button type="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </Panel>
  );
}
