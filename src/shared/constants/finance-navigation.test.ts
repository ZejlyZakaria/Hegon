import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Wallet } from "lucide-react";
import { FINANCE_MODULE, LIVE_MODULES, MODULES } from "./modules";
import { DOCK_APP_KEYS, GRID_APP_KEYS, OS_APPS } from "@/modules/dashboard-os/config";
import { DEFAULT_LAYOUT } from "@/modules/dashboard-os/layout";
import { FinanceOverview } from "@/modules/finance/components/FinanceOverview";
import Dock, { NAV_GROUPS } from "@/shared/components/navigation/Dock";

vi.mock("@/modules/finance/hooks/useFinanceAccounts", () => ({
  useFinanceAccounts: () => ({ data: [], isPending: false, isError: false }),
}));

const preferences = vi.hoisted(() => ({ hidden: [] as string[] }));
vi.mock("@/modules/settings/hooks/useSettings", () => ({
  useUserSettings: () => ({ data: { hidden_modules: preferences.hidden } }),
}));
vi.mock("@/shared/hooks/useInitOrg", () => ({ useInitOrg: () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/life/finance" }));
// Only registry data is under test; dashboard widgets must not fetch their data.
vi.mock("@/modules/dashboard-os/components/Widgets", () => ({
  WeatherWidget: () => null, EventsWidget: () => null, NowWatchingWidget: () => null,
  TodayWidget: () => null, HabitsWidget: () => null, BooksWidget: () => null, JournalWidget: () => null,
}));
vi.mock("@/modules/dashboard-os/components/PhotoWidget", () => ({ PhotoWidget: () => null }));
vi.mock("@/modules/dashboard-os/components/sport/SportWidget", () => ({ SportWidget: () => null }));

describe("Finance navigation integration", () => {
  it("keeps the Finance overview readable without exposing creation to demo users", () => {
    const html = renderToStaticMarkup(createElement(FinanceOverview, {
      userId: "demo-user", orgIds: ["demo-workspace"], canCreate: false,
    }));
    expect(html).toContain("No accounts yet");
    expect(html).toContain("Total Balance");
    expect(html).not.toContain("Add Account");
  });
  it("keeps every live module consistent across the catalog, navigation and OS registries", () => {
    const navigation = NAV_GROUPS.flat();
    for (const moduleMeta of LIVE_MODULES) {
      expect(navigation.filter(item => item.key === moduleMeta.key)).toHaveLength(1);
      expect(navigation.find(item => item.key === moduleMeta.key)).toMatchObject({ label: moduleMeta.label, href: moduleMeta.route });
      expect(OS_APPS[moduleMeta.key]).toMatchObject({ key: moduleMeta.key, label: moduleMeta.label, href: moduleMeta.route });
      expect(GRID_APP_KEYS.filter(key => key === moduleMeta.key)).toHaveLength(1);
      expect(DOCK_APP_KEYS.filter(key => key === moduleMeta.key)).toHaveLength(1);
    }
  });

  it("preserves the Finance route, live status and existing visual identity", () => {
    expect(MODULES.filter(moduleMeta => moduleMeta.key === FINANCE_MODULE.key)).toEqual([FINANCE_MODULE]);
    expect(FINANCE_MODULE).toMatchObject({ key: "finance", route: "/life/finance", accent: "#c5cbd6" });
    expect(LIVE_MODULES).toContain(FINANCE_MODULE);
    expect(NAV_GROUPS[0].find(item => item.key === FINANCE_MODULE.key)?.accent).toBe(FINANCE_MODULE.accent);
    expect(OS_APPS.finance).toMatchObject({ icon: Wallet, from: "#777f8d", to: "#313742" });
    expect(OS_APPS.finance.comingSoon).toBeUndefined();
  });

  it("uses valid unique keys and the same app order in the default dashboard grid", () => {
    for (const keys of [GRID_APP_KEYS, DOCK_APP_KEYS]) {
      expect(new Set(keys).size).toBe(keys.length);
      keys.forEach(key => expect(OS_APPS[key]).toBeDefined());
    }
    expect(DEFAULT_LAYOUT.filter(item => item.kind === "app").map(item => item.ref)).toEqual(GRID_APP_KEYS);
    expect(DEFAULT_LAYOUT.filter(item => item.id === "app:finance")).toHaveLength(1);
    expect(DOCK_APP_KEYS.filter(key => key !== "dashboard")).toEqual(NAV_GROUPS.flat().filter(item => !item.comingSoon).map(item => item.key));
    DOCK_APP_KEYS.forEach(key => expect(OS_APPS[key].comingSoon).toBeFalsy());
  });

  it("renders Finance through the canonical tile and respects owner/demo hidden-module preferences", () => {
    preferences.hidden = [];
    const visible = renderToStaticMarkup(createElement(Dock, { hiddenModules: [] }));
    expect(visible).toContain('href="/life/finance"');
    expect(visible).toContain('aria-label="Finance"');
    expect(visible).toContain('aria-current="page"');
    preferences.hidden = [FINANCE_MODULE.key];
    const hidden = renderToStaticMarkup(createElement(Dock, { hiddenModules: [FINANCE_MODULE.key] }));
    expect(hidden).not.toContain('href="/life/finance"');
    preferences.hidden = [];
  });
});
