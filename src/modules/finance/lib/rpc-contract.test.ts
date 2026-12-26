import { describe, expect, it } from "vitest";
import { parseAccounts, parseAccountReceipt } from "./rpc-contract";
import { FINANCE_KEYS } from "../hooks/query-keys";

const id = "10000000-0000-4000-8000-000000000001";
const row = { id, name: "Bank", kind: "bank", currency: "EUR", opened_on: "2026-04-30",
  archived_at: null, balance_minor: "9007199254740993" };

describe("Finance RPC response contracts", () => {
  it("preserves exact balances and an explicitly empty list", () => {
    expect(parseAccounts([row])[0].balance_minor).toBe("9007199254740993");
    expect(parseAccounts([])).toEqual([]);
  });
  it.each([null, {}, [{ ...row, balance_minor: "not-cents" }], [{ ...row, balance_minor: 10 }], [{ ...row, balance_minor: "9223372036854775808" }],
    [{ ...row, currency: "USD" }], [{ ...row, opened_on: "2026-02-30" }]])(
    "rejects malformed or inexact account data", (value) => expect(() => parseAccounts(value)).toThrow(),
  );
  it("requires a receipt matching the amount sent", () => {
    const receipt = { account_id: id, opening_transaction_id: id, balance_minor: row.balance_minor };
    expect(parseAccountReceipt(receipt, row.balance_minor)).toEqual(receipt);
    expect(() => parseAccountReceipt(null, "0")).toThrow();
    expect(() => parseAccountReceipt({ ...receipt, balance_minor: 1 }, "1")).toThrow();
    expect(() => parseAccountReceipt(receipt, "0")).toThrow();
  });
  it("keeps caches separate for users and workspaces", () => {
    const scope = { userId: "a", orgId: "x" };
    expect(FINANCE_KEYS.accounts(scope)).not.toEqual(FINANCE_KEYS.accounts({ ...scope, userId: "b" }));
    expect(FINANCE_KEYS.accounts(scope)).not.toEqual(FINANCE_KEYS.accounts({ ...scope, orgId: "y" }));
  });
});
