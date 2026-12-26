import type { AccountDraft, AccountInput } from "../types";

const integerMin = BigInt("-9223372036854775808");
const integerMax = BigInt("9223372036854775807");
const zero = BigInt(0);
const centsPerEuro = BigInt(100);
const euro = new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" });

export function formatBalance(minor: bigint): string {
  const magnitude = minor < zero ? -minor : minor;
  const major = magnitude / centsPerEuro;
  const signedMajor = minor < zero ? (major === zero ? -0 : -major) : major;
  return euro.formatToParts(signedMajor).map((part) =>
    part.type === "fraction" ? (magnitude % centsPerEuro).toString().padStart(2, "0") : part.value,
  ).join("");
}

export function validateAccount(draft: AccountDraft): AccountInput {
  const name = draft.name.trim();
  if (!name || [...name].length > 120) throw new Error("Enter an account name of up to 120 characters.");
  if (draft.kind !== "bank" && draft.kind !== "cash") throw new Error("Choose Bank or Cash.");
  const date = new Date(draft.openedOn + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.openedOn) || draft.openedOn.startsWith("0000")
    || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== draft.openedOn) {
    throw new Error("Enter a valid opening date.");
  }
  const match = /^(-?)(\d{1,17})(?:[.,](\d{1,2}))?$/.exec(draft.openingBalance.trim());
  if (!match) throw new Error("Enter an opening balance with up to two decimal places.");
  const [, sign, whole, cents = ""] = match;
  const magnitude = BigInt(whole + cents.padEnd(2, "0"));
  const minor = sign ? -magnitude : magnitude;
  if (minor < integerMin || minor > integerMax) throw new Error("The opening balance is outside the supported range.");
  return { name, kind: draft.kind, openedOn: draft.openedOn, openingMinor: minor.toString() };
}
