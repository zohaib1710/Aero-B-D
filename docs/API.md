# HTTP API contract

## Simplified sale plans - 1 December 2026

New sales use booking amount, discount, months, None/Quarterly/Semiannual, and payment method. Quarterly/semiannual means one double-sized installment every third/sixth month within the chosen period. There is no editable base price. Ongoing per-sale discount and remaining-plan changes live in customer profiles; arbitrary amounts received are recorded under Payments. Public APIs reject base-price overrides and custom schedule groups. See [current contracts and rules](FLEXIBLE-SALES.md).

This release requires `202612010001_flexible_sales.sql` and `202612010002_simple_sale_plans.sql`. Both were applied to the configured Supabase project on 1 December 2026 after a successful disposable rehearsal. The operator confirmed that sale 19's paid schedule was correct; its receipt allocations were reconciled separately with their original rows preserved in the audit log. All three sale balances and existing receipt/schedule values were verified unchanged. Runtime grants were updated. No database backup was created, as requested.

The flexible-sales release changes pricing, plans, integrated booking, and payment confirmation. Use [Flexible sales](FLEXIBLE-SALES.md#api-workflow) for the current financial mutation contracts and PDF/inventory interfaces.

The additive assistant interfaces and streamed event contracts are documented in [Aero Assistant](ASSISTANT.md#interfaces). They reuse session authentication and CSRF protection; existing business endpoints retain their contracts.

All business endpoints use `/api/v1`. The typed validation schemas and response interfaces live in `@aero-group/contracts`. Money is a decimal string; counts and numeric record IDs are numbers. Dates are `YYYY-MM-DD` business dates; timestamps retain their timezone/instant.

Collections return `{items,total,page,pageSize}`. Supported page sizes are 1–100, default 25. `page` starts at 1. Search is `q`; sale filters are `status`, `floor_id`, `type_id`, `officer_id` and `customer_id`. The server validates sorting against a whitelist; user input never becomes a SQL identifier. Officers cannot override their own scope with an officer filter.

Errors return `{error:{code,message,details?,requestId}}`. Validation details contain field/message pairs. 400 means invalid input or business rule, 401 means no valid session, 403 means forbidden, 404 missing resource, 409 conflict, 429 throttled, 503 unavailable or not configured. Operational logs contain request IDs and error codes, not SQL parameters or personal data.

## Authentication

`GET /auth/csrf` sets an HttpOnly CSRF cookie and returns its matching token. All subsequent browser mutations send that token in `X-CSRF-Token`; cookies are sent on the same origin. Cross-origin writes are rejected. `POST /auth/login` accepts email/password and returns the staff profile while setting HttpOnly access/refresh cookies. `GET /auth/me` validates identity and active staff membership. `POST /auth/logout` revokes the local session and clears cookies.

`POST /auth/forgot-password` returns a generic response to avoid account enumeration. Auth emails link to `GET /auth/confirm?token_hash=...&type=invite|recovery`. It establishes a password-update flow and redirects to `/reset-password`. `POST /auth/reset-password` requires that flow and a password of at least 12 characters. Public signup is disabled at Supabase.

## Business endpoints

| Area              | Endpoints                                                                                                                 | Access                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Branding          | `GET /branding`                                                                                                           | Public, approved business fields only                                            |
| Customers         | `GET/POST /customers`, `GET/PATCH /customers/:id`                                                                         | Shared directory; officer editing requires creator or assigned-sale relationship |
| Customer history  | `GET /customers/:id/receipts`, `/followups`, `/reminders`                                                                 | Server scopes rows and summary totals to permitted sales                         |
| Sales             | `GET /sales`, `GET /sales/:id`, `POST /sales/preview`, `POST /sales`                                                      | Detail scoped to assigned officer; creation admin/manager/officer                |
| Sale history      | `GET /sales/:id/receipts`, `/followups`, `/reminders`                                                                     | Same sale permission                                                             |
| Recovery          | `GET /recovery/dashboard`, `GET /recovery/alerts`, `POST /followups`                                                      | Officer scope enforced                                                           |
| Receipts          | `GET/POST /receipts`, `POST /receipts/preview`, `POST /receipts/:id/clear`, `/bounce`                                     | Admin/manager/accounts                                                           |
| Reversal / waiver | `POST /receipts/:id/reverse`, `POST /fees/:id/waive`                                                                      | Admin/manager, with reason                                                       |
| Cancellation      | `POST /sales/:id/cancel`                                                                                                  | Admin/manager, with reason                                                       |
| Inventory         | `GET /lookups`, `/floors`, `/customer-types`, `/shops`; inventory create/update; `POST /shops/bulk`; unused type deletion | Reads authenticated, mutations admin/manager                                     |
| Rules             | `GET /settings`, `PUT /settings/:key`                                                                                     | Admin/manager                                                                    |
| Company           | `GET /business`, `PATCH /business`                                                                                        | Read authenticated, update admin                                                 |
| Staff             | `GET /staff`, `POST /staff/invite`, `PATCH /staff/:id`                                                                    | Admin only; final active admin and self-access protected                         |
| Reminders         | `GET /sales/:id/reminder-preview`; `POST /sales/:id/remind` with `channel` email/sms/whatsapp; `GET /reminders`           | Preview/create scoped by sale; global history admin/manager                      |
| Operations        | `GET /operations`, `POST /jobs/nightly`, `POST /reminders/dispatch`                                                       | Admin/manager; deployment switches still enforced                                |

`POST /receipts` requires a UUID `Idempotency-Key`. Retrying the identical payment with the same key returns its original result; changing its body or actor conflicts. The UI keeps the key when retrying an unchanged submission.

`POST /sales/preview` requires `customer_id`, `shop_id`, and `plan`, with optional `discount_pct`. New non-Tanant discounts default to 10%; Tanant keeps its fixed eligible-floor discount. The response includes decimal-string prices, effective discount, exact weighted monthly schedule, and a preview token. Creating the sale requires that token, an idempotency key, and its booking payment. Revisions preserve paid history and require reviewed versions. See [the complete financial workflow](FLEXIBLE-SALES.md#api-workflow) for contracts, confirmation, extra payments, and PDF exports.

The initial sale detail includes its schedule and first history pages; subsequent history pages use dedicated endpoints. Cancelled sales leave the recovery view, matching version 1. Customer financial summaries describe active/completed sales; historical receipts can also include cancelled permitted sales.

`GET /recovery/insights` supplies the dashboard's financial graphs. Dashboard totals, insights, alerts and the sales list share the same floor/type/status/search/officer/customer filters; an officer's identity always overrides a supplied officer filter. Every filter applies to the complete dashboard. Status selects sales by their current recovery status, including their historical principal allocations; alerts retain their installment-level meaning within those matching sales. Pagination and sorting affect the table only. The response has an `as_of` Karachi business date, four `ageing` bands (1–30, 31–60, 61–90 and 91+ days), eight `upcoming` seven-day periods from that date, and six monthly `collections` periods including the current month. Amounts are decimal strings; unpaid installment counts are integers. Ageing reconciles with existing overdue principal. Collections sum principal receipt allocations by receipt date, excluding fees, unallocated advances, bounced/reversed and future-dated receipts. All graphs use the currently permitted active/completed portfolio, excluding cancelled sales. Empty periods contain zero amounts. The endpoint reads existing records and requires no database migration.

Internal job endpoints `/internal/nightly` and `/internal/dispatch` require a separate 32+ character Bearer job secret and are not browser/session endpoints. They do not accept arbitrary SQL or financial dates. `/health` checks the process; `/ready` also checks the application database schema. Job execution and email are off by default.
