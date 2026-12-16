# Universal MCP Builder

A working **MCP server** that turns one business request — *"Build me an online store"* — into a
running full-stack application: storefront, admin console, database, accounts, checkout, inventory,
original artwork and an integration test suite.

The generated app is **real software, not a mockup or a spec**. Every build runs syntax checks and
the app's own API tests before it is reported as verified. Generated apps use **Node.js only** —
built-in `node:http`, built-in `node:sqlite`, vanilla ES modules and hand-written CSS. There is no
framework, no bundler, no ORM and **zero runtime dependencies**.

```
You:  Build me an online store.

Builder:  plan → scaffold → artwork → SQLite seed → static check → integration tests → BUILD_REPORT.md
          12/12 tests passed · VERIFIED · http://127.0.0.1:3000
```

---

## The verified example

`examples/online-store` was produced by the demo command in this repository and is ready to run:

- **Harbor & Pine** — a WoodMart-*inspired* home/lifestyle storefront (layout patterns only; all code
  and artwork are original, no paid theme code or assets are copied)
- 8 products, 4 collections, search, filters, sort, cart drawer, cart page, checkout, order
  confirmation, order tracking, customer accounts, newsletter
- Admin console with dashboard KPIs, 14-day chart, product CRUD, order status pipeline, customers,
  storefront settings and password change
- **12/12 integration tests passed**, static check passed, report in
  [`examples/online-store/BUILD_REPORT.md`](examples/online-store/BUILD_REPORT.md)
- First-run admin password is in `examples/online-store/data/ADMIN-CREDENTIALS.txt` (git-ignored).
  Delete `data/store.db` and run `npm run init` to reseed with `ADMIN_EMAIL`/`ADMIN_PASSWORD`.

Run it:

```bash
cd examples/online-store
npm test        # 12 API tests, no install needed
npm start       # → http://127.0.0.1:3000  and  /admin
```

---

## Quick start

Requirements: **Node.js 22.5+** (developed and verified on Node 24.15, Windows 11). Nothing else.

```bash
npm install     # installs only the MCP SDK + zod for the builder itself
npm test        # builder tests: unit + end-to-end build
npm run demo    # rebuilds examples/online-store from the prompt
```

The builder has two dependencies, both for the MCP protocol layer. The apps it generates have none.

### One-prompt command line

```bash
node bin/build.mjs "Build me an online store"
node bin/build.mjs "A primary school site with admissions and news" --dir examples/school
node bin/build.mjs "Restaurant site with menu and table booking" --dir examples/bistro
node bin/build.mjs "CRM for a design agency with leads and deals" --archetype crm
node bin/build.mjs "Build me an online store" --images openverse   # optional CC photos
```

Useful flags: `--dir`, `--archetype`, `--force`, `--images generated|openverse`, `--no-verify`
(not recommended), `--json`. The command exits non-zero when verification fails.

Approvals for destructive MCP operations happen in the human's terminal:

```bash
npm run approve -- --list
npm run approve -- ap_1a2b3c4d5e
npm run approve -- ap_1a2b3c4d5e --deny
```

---

## Connect it to your coding agent

The server is stdio-based and works with any MCP-capable client. All tools are prefixed
`builder_`.

### OpenCode (V2 config)

Add to `opencode.jsonc` (project or `~/.config/opencode/opencode.jsonc`), using an absolute path:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "universal": {
        "type": "local",
        "command": ["node", "C:/Users/you/Desktop/universal mcp/mcp/server.mjs"],
        "cwd": "C:/Users/you/Desktop/universal mcp",
        "environment": {
          "BUILDER_WORKSPACE": "C:/Users/you/Desktop/universal mcp"
        },
        "protocol": "legacy"
      }
    }
  }
}
```

Tools appear as `universal_builder_*` (or `tools.universal.builder_*` under Code Mode). `protocol:
"legacy"` skips OpenCode's probe for the newer 2026-07-28 revision, which this SDK predates.

### Claude Desktop / other clients

```json
{
  "mcpServers": {
    "universal-builder": {
      "command": "node",
      "args": ["C:/Users/you/Desktop/universal mcp/mcp/server.mjs"],
      "env": { "BUILDER_WORKSPACE": "C:/Users/you/Desktop/universal mcp" }
    }
  }
}
```

Then ask the agent:

> Use the universal-builder MCP server. Call `builder_build_project` with the prompt
> "Build me an online store". Only say it succeeded if the result says verified. Start a preview
> when done.

The server ships agent instructions (workflow, verification rules, approval flow) in the MCP
`initialize` response.

---

## MCP tools

| Tool | What it does |
| --- | --- |
| `builder_analyze_project` | Analyze a request into structured requirements, audience, brand, currency, archetype and a technology-selection rationale. Uses offline deterministic analysis by default, with optional Ollama or OpenAI-compatible API; provider failures fall back to offline. Writes nothing. |
| `builder_test_ai_provider` | Probe the configured AI provider (`BUILDER_AI_*`). Offline mode reports ready without network access. Never returns credentials or response bodies. |
| `builder_plan_project` | Detect archetype, modules, pages, design, seed catalog, confidence and limits. Accepts optional `analysis` so brand, currency, requirements and stack rationale are applied. Writes nothing. |
| `builder_build_project` | Full one-prompt build + verification + `BUILD_REPORT.md`. Accepts optional `analysis`; returns `verified` and real test counts. |
| `builder_scaffold_project` | Write the app source/config/catalog only. Accepts optional `analysis`. |
| `builder_generate_images` | Generate original SVG artwork + license manifest; optional Openverse photos. |
| `builder_setup_database` | Create/seed SQLite and the operator account. Reseed requires human approval. |
| `builder_verify_project` | Static check + full API test suite. |
| `builder_run_static_check` | Syntax-check modules, validate JSON, verify every manifest image. |
| `builder_run_tests` | Run only the generated app's `node:test` suite. |
| `builder_fix_errors` | Restore missing template files, regenerate artwork, re-verify (never touches `data/`). |
| `builder_list_files` | List project source files. |
| `builder_read_file` | Read a file inside the project (path-sandboxed). |
| `builder_write_file` | Create/replace a file; JSON is validated first. |
| `builder_edit_file` | Exact-string replacement, ambiguity-safe. |
| `builder_install_dependencies` | Validated `npm install --ignore-scripts --no-audit --no-fund`. |
| `builder_run_command` | One allowlisted command (node/npm/npx/git/tsc), no shell. |
| `builder_delete_path` | Delete a file/directory — **always** requires human approval. |
| `builder_check_approval` | Inspect one approval or list pending ones. |
| `builder_start_preview` | Start the app on `127.0.0.1`, wait for `/api/health`, return URLs. |
| `builder_stop_preview` | Stop one preview or all of them. |
| `builder_project_status` | Config, file/image counts, DB rows, report presence, last build outcome. |

---

## Supported business archetypes

Detection is keyword-weighted and transparent (it returns scores, matched keywords and confidence).
Every archetype can be forced explicitly.

| Archetype | Vocabulary / example | Order model |
| --- | --- | --- |
| `ecommerce` | products, collections, cart, checkout, shipping | Cart + checkout |
| `school` | programmes, admissions, open days | Request / application |
| `hospital` | departments, specialists, appointments | Appointment request |
| `restaurant` | menu, dishes, table reservations | Booking request |
| `crm` | leads, deals, pipeline, accounts | Pipeline entry |
| `erp` | suppliers, invoices, procurement, ledger | Request |
| `inventory` | SKUs, stock, warehouses, purchase orders | Request |
| `generic` | portfolio, agency, services | Request |

The same verified codebase is driven by `app.config.json`, so each archetype gets its own brand,
palette, copy, labels, statuses, fields, category structure and seeded catalog. Cart vocabulary
changes to "request/appointment" where a cart does not make sense; checkout, accounts, tracking and
the admin pipeline remain functional.

---

## How a build works

```
prompt
  │
  ├─ src/ai.mjs            optional requirements analysis (offline / Ollama / OpenAI-compatible)
  ├─ src/plan.mjs          weighted archetype detection → complete app config + seed plan
  ├─ src/scaffold.mjs      copy template, write app.config.json / data/catalog.json / README
  ├─ src/pipeline.mjs
  │    ├─ node scripts/images.mjs        original SVG artwork + manifest.json (CC0)
  │    ├─ node scripts/init-db.mjs       schema, catalog, admin account
  │    ├─ node scripts/check.mjs         syntax + JSON + image/manifest consistency
  │    └─ node --test tests/*.mjs        real API integration tests
  │
  └─ BUILD_REPORT.md                     claims only what actually ran
```

Requirements analysis (Phase 2A) feeds real planning and generation: brand name, slug, currency,
tagline, description, requirements, target users, pages, modules, entities, features, design direction
and technology recommendation are persisted in `app.config.json`, `BUILD_REPORT.md`, each generated
project's `README.md` and `builder_project_status`. Pages, modules and entities are canonicalised to
the selected archetype's actual generated routes and SQLite tables, so provider text never over-promises
unsupported functionality. The desktop app runs the analysis before generation and shows the
provider/fallback notice alongside all structured fields and the stack rationale. Builder planning
metadata stays internal: generated apps never serve `requirements`, `analysis` or `stack` through
`/api/config`, `/app-config.js` or admin settings. Theme selection stays fixed per archetype.

If verification fails, the build enters a bounded repair loop: restore missing template files,
regenerate the manifest/artwork, then verify again. Reports show `VERIFIED` **only** when both the
static check and all tests pass. A failed build exits non-zero and prints the captured output.

The generated suite exercises: health/config, static security headers, catalog search/filter/detail,
checkout validation, server-side repricing, stock decrement and oversell protection, order tracking,
admin auth + CRUD, customer registration/session/order history, credential leakage, newsletter,
settings and password rotation. UI flows were additionally verified manually in Chromium during
development (storefront, cart, checkout, admin dashboard/products/orders).

---

## What the generated app contains

- Storefront: home, catalog, product detail, cart drawer + page, checkout, confirmation, tracking,
  account/login/register; search, category and price filters, sorting, pagination, stock states,
  empty/error states, toasts, demo-data notice, responsive layout.
- Admin: KPI dashboard with 14-day revenue series and top products, product create/edit/hide/restore,
  order status pipeline with automatic restock on cancelled/refunded states, customers, storefront
  settings, password change with session invalidation.
- API: JSON over `node:http`, HttpOnly SameSite cookies, scrypt password hashes, hashed session
  tokens, rate limits on auth/checkout/newsletter, strict security headers and CSP, gzip + ETag
  static assets.
- SQLite schema (`node:sqlite`): users, sessions, categories, items, orders, order_items,
  subscribers, settings. Orders are repriced server-side and stock changes run in
  `BEGIN IMMEDIATE` transactions.
- Cart state is client-side until checkout; totals are recomputed on the server — browser-supplied
  prices are ignored.
- Zero runtime dependencies and no build step. `npm start` is the whole deployment story.

### Payments

Checkout is deliberately **demo mode**: it records a real order in SQLite but never collects card
data. `app.config.json` states that taking live payments requires the operator's own Stripe/PayPal
merchant credentials and a server-side integration. The README in every generated project explains
the correct webhook-based flow: create the session server-side after repricing, confirm from a
signed webhook, and keep merchant secrets in environment variables.

---

## Design and images

- **Design:** WoodMart-inspired *patterns* (category tiles, editorial hero, product grid, sticky
  header, promo band, newsletter) implemented from scratch. No paid theme files, CSS or assets are
  copied. The design credit is recorded in `app.config.json` and the build report.
- **Default artwork:** every hero, banner, collection and product image is an **original,
  deterministic SVG** generated locally by `lib/art.mjs` (15 motifs, seeded from the slug and
  palette). Files are registered in `public/images/manifest.json` with generator, seed, license
  (`CC0-1.0`) and source. No network access is needed.
- **Honesty:** generated artwork is labeled "Illustrative artwork" on product pages, and the
  storefront carries a persistent "Demo build · sample catalog and original generated artwork, not
  real inventory" notice. No testimonials or review counts are fabricated.
- **Optional photography:** `--images openverse` (or `builder_generate_images` with
  `source: "openverse"`) queries the no-key Openverse API for CC-licensed, commercially reusable
  images. Downloads are size/type checked, attribution is written to the manifest and
  `public/images/REMOTE-ATTRIBUTION.md`, and the build falls back to local artwork on any failure.
  Remote imagery is opt-in only; the default is offline-first.

---

## Safety model

- **Workspace sandbox:** every path resolves inside `BUILDER_WORKSPACE` (default: this repository).
  `..` and absolute escapes are refused. Existing non-generated directories are never overwritten,
  even with `force`.
- **No shell:** commands are tokenized into argv and spawned directly. `; | & < > `` are rejected.
  Only `node`, `npm`, `npx`, `git`, `tsc` are allowed; `npm install/publish/exec`, `git push/config`
  and destructive patterns are blocked or gated.
- **Human approval:** deletes, database reseeds and destructive command patterns create a
  single-use approval bound to a SHA-256-derived fingerprint of the exact operation, valid for 15 minutes,
  approved out-of-band with `npm run approve -- <id>`. The AI cannot self-approve. If the MCP server
  uses a custom `BUILDER_WORKSPACE`, run the approval command with the same environment variable so
  both processes read the same `.builder/approvals.json`.
- **Secrets:** builder child processes run with secret-looking environment variables removed
  (`*KEY*`, `*PASS*`, `*TOKEN*`, etc.). Admin passwords are never returned by the app API and are
  written only to `data/ADMIN-CREDENTIALS.txt` on first seed. `.env`, databases, credentials and
  build state are git-ignored.
- **No unrelated writes:** generated projects live in their own directory; deletes are relative to
  a generated project and refuse the project root.

---

## Tests

```bash
npm test              # 17 unit + 6 end-to-end tests (builder)
npm run test:unit
npm run test:e2e
cd examples/online-store && npm test   # 12 generated-app API tests
```

The end-to-end test builds a complete store from scratch, asserts the report and manifest, reruns
verification, rebuilds the same directory as a different business (proving the database is backed up
and reseeded), proves an unrelated directory is untouched, boots the generated server and exercises
health/static/security/catalog/checkout/tracking, and drives the MCP stdio server through
`initialize → tools/list → builder_plan_project → destructive-command approval`.

Latest run (2026-12-15, Node 24.15.0 / Windows): builder **23/23 passed** (17 unit + 6 end-to-end),
example store **12/12 passed**, static checks clean. See `examples/online-store/BUILD_REPORT.md`.

---

## Repository layout

```
mcp/server.mjs            MCP stdio server (22 tools: original 20 + analysis/provider test)
bin/build.mjs             one-prompt CLI
bin/approve.mjs           human approval CLI
src/config.mjs            workspace/template paths
src/archetypes.mjs        8 business domains: copy, themes, modules, seed catalogs
src/ai.mjs                optional AI requirements analysis + provider probe (offline default)
src/requirements.mjs      analysis sanitization, offline requirements and stack selection
src/plan.mjs              detection + deterministic plan
src/scaffold.mjs          project writer
src/pipeline.mjs          build → verify → repair → report
src/safety.mjs            sandbox, tokenizer, command policy, approvals
src/images.mjs            optional Openverse downloader with attribution
templates/app/            the generated-app template (server, SPA, CSS, tests, scripts)
test/                     builder unit + e2e tests
examples/online-store/    verified demo build
```

Generated project layout is documented in its own `README.md` (server, `lib/`, `public/`, `tests/`,
`scripts/`, `data/`, `BUILD_REPORT.md`).

---

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `BUILDER_WORKSPACE` | repository root | Sandbox root for generated projects and approvals. |
| `BUILDER_AI_PROVIDER` | `offline` | Requirements-analysis provider: `offline`, `ollama` or `openai-compatible`. |
| `BUILDER_AI_BASE_URL` | provider default | Ollama defaults to `http://127.0.0.1:11434`; required for `openai-compatible`. |
| `BUILDER_AI_MODEL` | provider default | Model name for Ollama or the OpenAI-compatible endpoint. |
| `BUILDER_AI_API_KEY` | unset | Optional OpenAI-compatible key. Never passed to generated-build subprocesses. |
| `BUILDER_AI_TIMEOUT_MS` | `45000` | Provider request timeout (clamped 3000–120000 ms). |
| `DEBUG` | unset | Print stack traces on CLI failures. |

The desktop app exposes these settings under **AI Settings**. Keys are held only by the Electron main
process, encrypted with the OS via `safeStorage` when available (otherwise session-only in memory,
never plaintext on disk), and never sent to the renderer, logs or generated projects. `BUILDER_AI_*`
is stripped by `safeEnv` before any generated build subprocess runs.

Generated apps read (`first seed only` for admin values): `PORT`, `HOST`, `DB_FILE`, `ADMIN_EMAIL`,
`ADMIN_PASSWORD`, `COOKIE_SECURE`. See `examples/online-store/.env.example`.

---

## Known limitations

- **Payments are demo-only.** No live processor or card collection. Real payments need merchant
  credentials, server-side session creation and signed webhooks.
- No outbound email, password reset or 2FA in generated apps. Orders/accounts are in-app only.
- Single operator/admin role; no granular staff permissions or audit log.
- Generated tests cover the API and critical flows. There is no browser automation suite in the
  generated project; UI verification is manual (performed for this example).
- `node:sqlite` is still labeled experimental by Node and may print a warning. No native build step
  is needed.
- One archetype per project. Multi-tenant SaaS, per-tenant theming and billing are out of scope.
- Currency/locale support is intentionally minimal (`en-US` formatting, one currency per project).
- The demo catalog, artwork and figures are sample data, not real inventory or testimonials.
- Openverse mode needs network access and license diligence per image; attribution is recorded but
  the operator remains responsible for verifying a license before commercial use.
- Approvals are stored in `.builder/approvals.json` and are local to the workspace; this is a
  human-in-the-loop gate, not a hardened multi-user authorization system.
- In-code browser preview is a local convenience; use a reverse proxy with TLS, `COOKIE_SECURE=1`
  and a backup of the SQLite file for production.

---

## License

Builder: MIT. Generated apps: MIT, with original CC0 artwork. WoodMart is a trademark of its owner;
this project is not affiliated with or endorsed by it and ships none of its code or assets.
