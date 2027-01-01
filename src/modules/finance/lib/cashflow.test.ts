import { describe, it, expect } from "vitest";
import { buildCashflow, completedMonthWindow } from "./cashflow";
import type { FinanceTransaction } from "../types";
const row = (kind: FinanceTransaction["kind"], amount_minor: string, operation_id: string, reverses_operation_id: string | null = null): FinanceTransaction => ({
  id: operation_id, operation_id, account_id: "a", kind, amount_minor,
  effective_on: "2026-12-10", created_at: "2027-01-01T00:00:00Z", memo: "", reverses_operation_id, corrects_operation_id: null,
});
describe("Complete ledger cashflow", () => {
  it("uses six completed calendar months across a year boundary", () => {
    expect(completedMonthWindow(new Date("2027-01-01T12:00:00Z"))).toEqual({start:"2026-07-01", end:"2027-01-01"});
  });
  it("uses the Finance Paris calendar at midnight boundaries", () => {
    expect(completedMonthWindow(new Date("2026-12-31T23:30:00Z"))).toEqual({start:"2026-07-01", end:"2027-01-01"});
  });
  it("excludes openings and transfers including their reversals", () => {
    const result = buildCashflow([row("opening","50000","o"),row("transfer","-500","t"),row("transfer","500","t"),row("reversal","500","r","t"),row("reversal","-500","r","t")],"2026-12-01","2027-01-01");
    expect(result[0]).toEqual({month:"2026-12",income:BigInt(0),expenses:BigInt(0)});
  });
  it("nets reversed income and expenses without rounding large amounts", () => {
    const result = buildCashflow([row("income","9223372036854775807","i"),row("expense","-72100","e"),row("reversal","72100","r","e"),row("expense","-70000","c")],"2026-12-01","2027-01-01");
    expect(result[0].income.toString()).toBe("9223372036854775807");
    expect(result[0].expenses.toString()).toBe("70000");
    expect(buildCashflow([row("income","100","i"),row("reversal","-100","r","i")],"2026-12-01","2027-01-01")[0].income).toBe(BigInt(0));
  });
  it("rejects an incomplete original history instead of guessing", () => {
    expect(() => buildCashflow([row("reversal","100","r","missing")],"2026-12-01","2027-01-01")).toThrow("complete");
  });
  it("includes the first day and excludes the next period boundary", () => {
    const rows = [{...row("income","100","i"),effective_on:"2026-12-01"},{...row("income","200","j"),effective_on:"2027-01-01"}];
    expect(buildCashflow(rows,"2026-12-01","2027-01-01")[0].income).toBe(BigInt(100));
    expect(buildCashflow([],"2026-07-01","2027-01-01")).toHaveLength(6);
  });
});
