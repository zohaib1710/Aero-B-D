# Aero Group

Internal property sales, customer relationships, and payment recovery for Aero Group of Companies.

## Stack

React + TypeScript + Vite, shadcn/Radix + Tailwind, TanStack Query/Table, React Hook Form/Zod and Recharts. Express/TypeScript serves the compiled interface and versioned API on Hostinger. PostgreSQL financial routines run in Supabase's private app schema; Supabase Auth manages staff identities.

## Getting started

Use Node.js 24. Copy .env.example to .env and configure a development Supabase project or local Supabase (Docker required). Preserve existing local database credentials separately for migration.

- npm ci
- npm run build
- npm run dev

Development UI: http://localhost:5173. Production entrypoint: npm start. The application deliberately has no fake login or production demo fallback. Supabase configuration is required for staff access; database migrations are required for business data.

## Layout

- apps/web: branded React interface, local company logo, and shadcn component source.
- apps/api: versioned API, session security, domain modules, PostgreSQL access and SMTP jobs.
- packages/contracts: shared validation, roles, dates and API types.
- supabase: private-schema migrations, development seed, Auth templates, role grants and opt-in schedules.
- scripts: guarded migration/import/reconciliation, administrator bootstrap, release packaging and encrypted exports.
- tests: disposable PostgreSQL/API checks and Playwright visual/accessibility workflows.
- db, src, public and test: archived version 1 financial/reference source. Its destructive JavaScript tests are excluded from npm test.

## Verification

Run npm run typecheck, npm test, npm run build, then npm run test:browser. First install the Playwright Chromium browser with npx playwright install chromium; a local system browser can be selected with PLAYWRIGHT_CHANNEL=chrome. Browser fixtures intercept API requests only in tests and never enable demo authentication in the app.

Run npm run format:check for consistent source formatting and npm run release after a successful build to create the Hostinger ZIP in artifacts.

## Operations

See [Implementation and launch status](docs/IMPLEMENTATION-STATUS.md), [Deployment](docs/DEPLOYMENT.md), [Migration and backup restoration](docs/MIGRATION.md), [API contract](docs/API.md), and [Financial compatibility](docs/COMPATIBILITY.md).

Jobs and email default to disabled. Real source data must be migrated and reconciled before enabling production writes; email additionally requires verified Hostinger SMTP. Do not run database reset/seed or archived tests against real data.

The dashboard includes a compact financial summary, principal-position visual, monthly principal collections, overdue ageing and an eight-week payment schedule, in light and dark themes. **Ask Aero** is a permission-aware, read-only Groq assistant and defaults to disabled. See [Assistant setup and behavior](docs/ASSISTANT.md) for the server-only key, usage limits, session-only chats and verification steps.

Business information and original logo are sourced from https://aerogroupintl.com/. This app uses PKR and Asia/Karachi business dates. SMS and WhatsApp are clearly labelled simulations.
