# Finance Demo Seed V1 (local only)

Creates one dedicated, editable synthetic Auth identity, its organization/profile/workspace,
and Finance data through the existing authenticated RPCs. It is not the public read-only
`is_demo` account mode. No schema/RLS changes or real financial data.

## Run

The only permitted origin is `http://127.0.0.1:55321`. Supply the local anon and local
service-role API keys in `HEGON_DEMO_ANON_KEY` / `HEGON_DEMO_ADMIN_KEY` to this process only;
never copy a production key or store credentials in the repository. Create a private directory
outside Git with Windows ACL access restricted to the current user and SYSTEM.

```powershell
$env:HEGON_DEMO_URL = 'http://127.0.0.1:55321'
$env:HEGON_DEMO_PRIVATE_DIR = 'C:\Users\ADMIN\Backups\HEGON\2027-01-01\finance-demo-v1'
# Supply the two LOCAL API keys privately, then:
node tools/finance-demo/seed.mjs
```

The private directory contains generated credentials and a seed manifest. Retain them for
retries; rerunning does not rotate passwords or delete/recreate accounts. Fixed command keys
and unchanged payloads reuse PostgreSQL idempotence receipts. A changed payload fails rather
than overwriting previous financial history. The seed can resume after interruption.
All HTTP destinations are origin-checked, redirects refused. Keys are never printed.

## Dataset / access

Login at `http://localhost:3000/auth?next=%2Flife%2Ffinance` with
`finance-demo-v1@hegon-local.invalid` and the password in the ACL-protected
`credentials.PRIVATE.json` (never paste it into chat/Git).

Five accounts: LCL Everyday, Revolut, Savings, Cash and Travel. Five opening entries,
194 original operations and one cancellation produce 218 ledger entries (18 transfers have
two legs). July-December 2026; 23 distinct merchant/recurring labels. Six EUR2300 salaries,
regular living expenses, savings/travel transfers, two trips and one cancelled purchase.
Zero opening supported; expenses generate negative ledger legs; original extreme/negative
fixtures are preserved under their original identity. Expected per-account balances are
recomputed with BigInt and compared to RPC output on every run.

No category/merchant columns exist: memo is the human-entered label. No merchant inference
or fabricated category is stored. The dedicated local demo identity has a presentation-only
category mapping; other identities and unknown labels remain Uncategorized.

## Verification / cleanup

Compare full-row hashes for the four Finance tables excluding the dedicated demo user before
and after seeding. Compare that user's four table hashes across a second run: they must be
identical. Verify authenticated list RPCs, denied direct-table access, denied foreign-org
reads and denied anonymous calls. Do not rely on row counts alone.

No automatic deletion is provided. For reversible logical cleanup, enumerate operations
belonging ONLY to the manifest user/org, exclude reversals and already reversed operations,
and cancel remaining original operations through `finance_cancel_operation` with durable
unique keys. This preserves openings and the audit history; it does not physically erase
accounts or make the seed disappear. Back up the manifest and verify the owner before doing it. This changes the demo state:
rerunning the seed will NOT undo cancellations, because the original command receipts remain.
Do not treat logical cleanup as a reset; a fresh dataset version needs separately reviewed keys.

Full physical removal is deliberately NOT executable here: immutable ledger triggers reject
DELETE and there is no account-deletion RPC. It requires a separately approved, targeted
maintenance procedure after exporting this demo identity's rows. Do not disable triggers,
relax RLS, delete fixtures or reset the database to clean up the demo.

## UI scope

Cashflow uses all history pages and six completed calendar months (exclusive end boundary),
netting linked reversals and excluding openings/transfers. It never publishes partial totals.
Full-history client aggregation is suitable for the current Dev sample; a backend aggregate
will be needed for large histories. Reserved / Safe to Spend / envelopes / upcoming remain
unavailable. The V3.1 icon palette is preserved exactly; white icon contrast is tested at
3:1 (non-text icons), not 4.5:1 for normal text.

## Overview V5 / design-system audit

The current code tokens take precedence over DESIGN.md, whose older surface palette and
button conventions differ from the live design system. No global tokens were changed.

- Surfaces: #0e0e11 / #161619 / #1e1e22 / #28282d; overlay #313137.
- Text: #ececee / #9e9ea6 / #707078; disabled #404048.
- Borders: white at 5%, 8%, 12%, 22%.
- Finance accent: #C7F464. No secondary Finance accent is defined.
- Inter; title 16px/600/1.2, body 14px/500/1.5, label 12px/500/1.3,
  micro 11px/400/1.35. Balance: fixed 30px/600, exact cents and trailing EUR symbol.
- Spacing: 4px base, 12px row gaps, 16px blocks, 16/20px panel padding.
- Radius: chip 6px, control/tile 8px, card 12px, modal 16px.
- Account/activity icons: 40px containers, 20px glyphs; controls 16px.
- Breakpoints: sm 640, md 768, lg 1024, xl 1280.

Canonical navigation leads directly into the compact balance/accounts column and
Cashflow/activity column. Mobile order is balance, cashflow, accounts, activity.
Financial Summary is removed; unavailable planning tools stay in a compact disclosure.
The solid Finance balance surface uses #0e0e11 text. Focus rings, shared Panel/Button/TabNav
primitives and semantic typography follow the existing code conventions.

Validation: 60 Finance tests, TypeScript, scoped ESLint and design-system coverage.
Authenticated Dev browser checks at 1440/1280/768/390px cover exact palette, overflow,
history, dialogs and keyboard/touch tooltips without submitting financial mutations.
Cashflow still reads complete ledger history; no new aggregate, reserve or budget engine.
