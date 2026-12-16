# Build report — Harbor & Pine

Generated **2026-12-14T13:17:36.320Z** by Universal MCP Builder.

## Request

> Build me an online store

## Plan

| Field | Value |
| --- | --- |
| Archetype | Online Store (ecommerce) |
| Detection confidence | 0.99 |
| Matched keywords | online store, store |
| Modules | catalog, search, filters, cart, checkout, accounts, orders, admin, inventory, customers, settings, newsletter |
| Pages | /, #/shop, #/product/:slug, #/cart, #/checkout, #/order/:reference, #/track, #/account, /admin |
| Stack | Node.js 22.5+ (built-in node:http and node:sqlite); Vanilla ES modules + hand-written CSS (no build step); SQLite (file-backed, WAL) |
| Runtime dependencies | 0 |
| Design | WoodMart — pattern-inspired original implementation |

## Generated

- 41 project files
- 8 seeded products across 4 categories
- 16 images (39.6 KB), licenses: CC0-1.0
- SQLite database seeded: 8 products, 4 categories, 1 user account(s)
- Admin console at `/admin`; credential file: `existing account`

## Verification

| Check | Result | Detail |
| --- | --- | --- |
| Static check (`npm run check`) | PASS | 14 modules, 16 licensed images, 0 failures |
| Tests (`npm test`) | PASS | 12 passed, 0 failed (1130 ms) |
| End-to-end status | **VERIFIED** | No repairs needed |

> Verified with real test execution. Claims in this report are limited to checks that ran.

## Run it

```bash
cd online-store
npm start
# http://127.0.0.1:3000        storefront
# http://127.0.0.1:3000/admin operator console
```

## Known limitations

- No live payment processor is connected; checkout records orders only.
- No outbound email is sent (order/account notifications are in-app).
- Admin console is designed for a single store operator role.
- Demo catalog is sample data, not verified inventory.
- Email delivery and password reset are out of scope for the prototype.

## Image provenance

All default artwork is original, deterministic SVG generated locally (CC0-1.0).
See `public/images/manifest.json` for per-file seeds, licenses and generator metadata.

## Timing

Build start: 2026-12-14T13:17:33.264Z
Total build time: 3.1s
