import { describe, expect, it } from "vitest";
import { formatBalance, validateAccount } from "./account-values";
import type { AccountDraft } from "../types";

const draft: AccountDraft = { name: " Bank ", kind: "bank", openingBalance: "", openedOn: "2026-04-30" };

describe("Finance account balances", () => {
  it.each([
    ["0", "0"], ["-0.01", "-1"], ["2,3", "230"], ["2300.01", "230001"],
    ["92233720368547758.07", "9223372036854775807"],
    ["-92233720368547758.08", "-9223372036854775808"],
  ])("converts %s to exact cents", (openingBalance, expected) => {
    expect(validateAccount({ ...draft, openingBalance })).toEqual({
      name: "Bank", kind: "bank", openedOn: "2026-04-30", openingMinor: expected,
    });
  });

  it.each(["", "0.001", "1e2", "1,200.20", "92233720368547758.08", "-92233720368547758.09"])(
    "rejects invalid or out-of-range amounts (%s)",
    (openingBalance) => expect(() => validateAccount({ ...draft, openingBalance })).toThrow(),
  );

  it("rejects calendar rollover and accepts a leap day", () => {
    expect(() => validateAccount({ ...draft, openingBalance: "0", openedOn: "2026-02-29" })).toThrow();
    expect(validateAccount({ ...draft, openingBalance: "0", openedOn: "2028-02-29" }).openedOn).toBe("2028-02-29");
  });

  it("formats cents, negative sub-euro amounts and large totals without rounding", () => {
    expect(formatBalance(BigInt(1))).toBe("€0.01");
    expect(formatBalance(BigInt(-1))).toBe("-€0.01");
    expect(formatBalance(BigInt("9223372036854775807") + BigInt(42))).toBe("€92,233,720,368,547,758.49");
  });
});
