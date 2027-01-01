"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { toast } from "@/shared/utils/toast";
import { useCreateFinanceAccount } from "../hooks/useFinanceAccounts";
import { validateAccount } from "../lib/account-values";
import type { AccountDraft, AccountInput, FinanceScope } from "../types";

function saveError(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  if (code === "42501") return "You don’t have permission to add an account in this workspace.";
  if (code === "23505") return "This request conflicts with an earlier one. Check your accounts before trying again.";
  return "We couldn’t confirm the account was saved. You can try again with the same details.";
}

export function AddAccountDialog({ scope }: { scope: FinanceScope }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<AccountDraft>(() => ({
    name: "", kind: "bank", openingBalance: "",
    openedOn: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date()),
  }));
  const mutation = useCreateFinanceAccount(scope);
  const pending = useRef(false);
  // Keep the key across timeouts, retries and reopening the dialog with the same draft.
  const attempts = useRef(new Map<string, string>());

  function update<K extends keyof AccountDraft>(field: K, value: AccountDraft[K]) {
    setDraft((current) => ({ ...current, [field]: value }));
    setError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    let input: AccountInput;
    try {
      input = validateAccount(draft);
    } catch (validationError) {
      setError((validationError as Error).message);
      return;
    }

    pending.current = true;
    setError(undefined);
    try {
      const fingerprint = JSON.stringify(input);
      let key = attempts.current.get(fingerprint);
      if (!key) {
        key = crypto.randomUUID();
        attempts.current.set(fingerprint, key);
      }
      await mutation.mutateAsync({ input, key });
      attempts.current.delete(fingerprint);
      setDraft((current) => ({ ...current, name: "", kind: "bank", openingBalance: "" }));
      setOpen(false);
      toast.success("Account added");
    } catch (requestError) {
      setError(saveError(requestError));
    } finally {
      pending.current = false;
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!pending.current) setOpen(next); }}>
      <DialogTrigger asChild>
        <Button type="button" variant="accent" aria-label="Add Account" className="size-9 px-0 text-surface-0 sm:w-auto sm:px-3" style={{ backgroundColor: "var(--color-accent-finance)" }}><Plus className="size-4" aria-hidden="true" /><span className="hidden sm:inline">Add Account</span></Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" showCloseButton={!mutation.isPending}>
        <DialogHeader className="text-left">
          <DialogTitle>Add Account</DialogTitle>
          <DialogDescription>Enter the balance you had on the opening date.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} aria-busy={mutation.isPending} aria-describedby={error ? id + "-error" : undefined} className="space-y-5">
          <fieldset disabled={mutation.isPending} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={id + "-name"}>Account name</Label>
              <Input id={id + "-name"} required maxLength={120} value={draft.name}
                placeholder="e.g. Main account" onChange={(event) => update("name", event.target.value)} />
            </div>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-text-primary">Account type</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["bank", "cash"] as const).map((kind) => (
                  <label key={kind} className="flex h-9 cursor-pointer items-center gap-2 rounded-control border border-border-default bg-surface-2 px-3 text-sm text-text-secondary has-checked:border-border-focus has-checked:text-text-primary">
                    <input type="radio" name={id + "-kind"} value={kind} checked={draft.kind === kind}
                      className="accent-zinc-300" onChange={() => update("kind", kind)} />
                    {kind === "bank" ? "Bank" : "Cash"}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={id + "-balance"}>Opening balance (EUR)</Label>
                <Input id={id + "-balance"} required inputMode="decimal" maxLength={21}
                  value={draft.openingBalance} placeholder="0.00"
                  onChange={(event) => update("openingBalance", event.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id + "-date"}>Opening date</Label>
                <Input id={id + "-date"} type="date" required value={draft.openedOn}
                  onChange={(event) => update("openedOn", event.target.value)} />
              </div>
            </div>
          </fieldset>
          {error && <p id={id + "-error"} role="alert" className="text-sm text-text-primary">{error}</p>}
          <DialogFooter>
            <Button type="button" disabled={mutation.isPending} onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="contrast" disabled={mutation.isPending}>
              {mutation.isPending ? "Adding account…" : "Add Account"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
