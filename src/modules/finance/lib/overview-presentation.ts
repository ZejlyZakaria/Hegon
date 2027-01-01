import { formatBalance } from "./account-values";
import type { FinanceTransaction } from "../types";
export function recentSelection(rows: FinanceTransaction[], daily: boolean) {
  return (daily ? rows.filter(r => r.kind === "income" || r.kind === "expense") : rows).slice(0, 8);
}
export function cashflowScale(values: bigint[]) {
  const maximum = values.reduce((a,b) => a > b ? a : b, BigInt(0));
  if (maximum === BigInt(0)) return { top: BigInt(10000), step: BigInt(2500) };
  const raw = (maximum + BigInt(3)) / BigInt(4);
  const unit = BigInt(10) ** BigInt(raw.toString().length - 1);
  const step = ((raw + unit - BigInt(1)) / unit) * unit;
  return { top: step * BigInt(4), step };
}
export function axisMoney(minor: bigint) {
  if (minor % BigInt(100) !== BigInt(0)) return formatBalance(minor);
  return new Intl.NumberFormat("en-GB", {style:"currency",currency:"EUR",notation:"compact",maximumFractionDigits:1}).format(minor / BigInt(100));
}

/** Presentation only: preserve exact en-GB digits, move the EUR symbol to the right. */
export function formatBalanceTrailing(minor: bigint) {
  return formatBalance(minor).replace("\u20ac", "") + "\u00a0\u20ac";
}
