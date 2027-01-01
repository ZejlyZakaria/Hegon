import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccountsList, BalanceSummary, PendingSection } from "./FinanceOverview";
import type { FinanceAccount } from "../types";

const account: FinanceAccount = {
  id: "test", name: "Archived cash", kind: "cash", currency: "EUR",
  opened_on: "2027-01-01", archived_at: "2027-01-01", balance_minor: "-1",
};

describe("Finance overview presentation", () => {
  it("keeps an empty account list distinct from a zero balance", () => {
    expect(renderToStaticMarkup(createElement(AccountsList, { accounts: [] }))).toContain("No accounts yet");
    const summary = renderToStaticMarkup(createElement(BalanceSummary, { total: BigInt(0), count: 0 }));
    expect(summary).toContain("0.00\u00a0\u20ac");
    expect(summary).not.toContain("animate-pulse");
  });
  it("preserves signed cents and labels archived accounts", () => {
    const html = renderToStaticMarkup(createElement(AccountsList, { accounts: [account] }));
    expect(html).toContain("-\u20ac0.01");
    expect(html).toContain("Archived");
  });
  it("renders extreme totals exactly and does not invent available money", () => {
    const html = renderToStaticMarkup(createElement(BalanceSummary, { total: BigInt("9223372036854775807"), count: 4 }));
    expect(html).toContain("92,233,720,368,547,758.07\u00a0\u20ac");
    expect(html).toContain("var(--color-accent-finance)");
    expect(html).not.toContain("Reserved");
    expect(html).not.toContain("Safe to Spend");
  });
  it("states unavailable aggregates and planned features explicitly", () => {
    expect(renderToStaticMarkup(createElement(PendingSection, { title: "Upcoming", icon: "upcoming" }))).toContain("Not available yet");
  });
});
