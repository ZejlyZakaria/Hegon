import { describe, it, expect } from "vitest";
import { cashflowScale, axisMoney, recentSelection, formatBalanceTrailing } from "./overview-presentation";
import { DEMO_CATEGORY_LABELS, demoCategory } from "./demo-categories";
import { FINANCE_CATEGORIES } from "../components/CategoryIcon";
import type { FinanceTransaction } from "../types";

describe("Demo-only presentation categories", () => {
  it("maps the 23 exact seed labels and covers all 12 approved categories", () => {
    expect(Object.keys(DEMO_CATEGORY_LABELS)).toHaveLength(23);
    expect(new Set(Object.values(DEMO_CATEGORY_LABELS).filter(Boolean))).toEqual(new Set(Object.keys(FINANCE_CATEGORIES)));
  });
  it("never infers categories for unknown labels or a non-demo identity", () => {
    expect(demoCategory("Maison Mode",false)).toBeNull();
    expect(demoCategory("Maison Mode",true)).toBe("shopping");
    expect(demoCategory("Maison Mode online",true)).toBeNull();
    expect(demoCategory("maison mode",true)).toBeNull();
    expect(demoCategory("Studio Horizon - Salary",true)).toBeNull();
  });
});
describe("Exact monetary chart scale", () => {
  it.each([BigInt(1),BigInt(230000),BigInt("9223372036854775807")])("scales above %s, in four equal intervals from zero", value => {
    const scale=cashflowScale([value]);expect(scale.top).toBeGreaterThanOrEqual(value);expect(scale.top).toBe(scale.step*BigInt(4));
  });
  it("handles empty months and sub-euro ticks", () => {
    expect(cashflowScale([]).top).toBe(BigInt(10000));expect(axisMoney(BigInt(1))).toBe("\u20ac0.01");
    expect(axisMoney(BigInt(0))).toContain("\u20ac0");
  });
});
describe("Explicit recent activity selection", () => {
  it("exposes daily entries without removing transfer or reversal history", () => {
    const rows=["transfer","reversal","expense","income"].map((kind,i)=>({kind,id:String(i)})) as FinanceTransaction[];
    expect(recentSelection(rows,true).map(r=>r.kind)).toEqual(["expense","income"]);
    expect(recentSelection(rows,false)).toEqual(rows);expect(rows).toHaveLength(4);
  });
});

describe("Right-aligned EUR presentation", () => {
  it.each([
    ["0", "0.00\u00a0\u20ac"],
    ["-1", "-0.01\u00a0\u20ac"],
    ["9223372036854775808", "92,233,720,368,547,758.08\u00a0\u20ac"],
  ])("formats %s without changing exact cents", (minor, expected) => {
    expect(formatBalanceTrailing(BigInt(minor))).toBe(expected);
  });
});
