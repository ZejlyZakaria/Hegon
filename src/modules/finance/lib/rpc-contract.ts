import { z } from "zod";

const minor = z.string().regex(/^-?(0|[1-9][0-9]{0,18})$/).refine((value) =>
  /^-?(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) >= BigInt("-9223372036854775808") && BigInt(value) <= BigInt("9223372036854775807"),
);
const account = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  kind: z.enum(["bank", "cash"]),
  currency: z.literal("EUR"),
  opened_on: z.iso.date(),
  archived_at: z.iso.datetime({ offset: true }).nullable(),
  balance_minor: minor,
});
const receipt = z.object({
  account_id: z.uuid(),
  opening_transaction_id: z.uuid(),
  balance_minor: minor,
});

export function parseAccounts(value: unknown) {
  const result = z.array(account).safeParse(value);
  if (!result.success) throw new Error("Finance returned an invalid account list. Please try again.");
  return result.data;
}

export function parseAccountReceipt(value: unknown, expectedMinor: string) {
  const result = receipt.safeParse(value);
  if (!result.success || result.data.balance_minor !== expectedMinor) {
    throw new Error("The account creation response could not be confirmed.");
  }
  return result.data;
}
