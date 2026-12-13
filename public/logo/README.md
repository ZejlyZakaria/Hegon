# HEGON — The Life Grid / Golden Geometry V2

`hegon-symbol.svg` is the approved master. Keep its geometry, viewBox, transparent background and colours unchanged.

- Digital Indigo: `#5264E8`
- Human Coral: `#FF795F`
- Graphite: `#0E0E11`
- Soft White: `#F4F4F5`
- Tagline: **One life. One system.**
- Philosophy: **Intelligence meets humanity.**

UI surfaces render this SVG through `BrandSymbol`. The desktop Dock uses 32 px; compact mobile/onboarding headers use 28 px. The symbol itself has no background or colour filter.

Run `node scripts/generate-brand-assets.mjs` from the repository root to regenerate:

- `src/app/favicon.ico`: transparent 16, 32 and 48 px frames.
- `src/app/icon.png`: 512 px application icon on Graphite.
- `src/app/apple-icon.png`: 180 px Apple touch icon on Graphite.

Next.js exposes these through its metadata file conventions. Metadata also links directly to the master SVG for scalable browser icons. There is no PWA manifest or service worker in this project; none is introduced by this change.

All previous logo assets remain available. `legacy/app-favicon.ico` and `legacy/app-icon.png` preserve the replaced app-directory icons; regeneration never overwrites these backups. They are rollback assets and are not linked by application metadata.
