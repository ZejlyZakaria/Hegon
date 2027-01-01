import type { FinanceTransaction } from "../types";

export function completedMonthWindow(now = new Date()) {
  const [year, month] = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit" }).format(now).split("-").map(Number);
  const end = new Date(Date.UTC(year, month - 1, 1));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 6, 1));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

export function buildCashflow(rows: FinanceTransaction[], start: string, end: string) {
  const months = new Map<string, { month: string; income: bigint; expenses: bigint }>();
  const cursor = new Date(start + "T00:00:00Z");
  while (cursor.toISOString().slice(0, 10) < end) {
    const month = cursor.toISOString().slice(0, 7);
    months.set(month, { month, income: BigInt(0), expenses: BigInt(0) });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const originals = new Map(rows.filter(r => r.operation_id && r.kind !== "reversal").map(r => [r.operation_id, r.kind]));
  for (const row of rows) {
    if (row.effective_on < start || row.effective_on >= end) continue;
    const month = months.get(row.effective_on.slice(0, 7));
    if (!month) continue;
    const kind = row.kind === "reversal" ? originals.get(row.reverses_operation_id) : row.kind;
    if (row.kind === "reversal" && !kind) throw new Error("Cashflow requires the complete original operation history.");
    if (kind === "income") month.income += BigInt(row.amount_minor);
    if (kind === "expense") month.expenses -= BigInt(row.amount_minor);
  }
  return [...months.values()];
}
