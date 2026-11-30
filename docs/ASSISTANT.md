# Aero Assistant

The assistant uses Groq `openai/gpt-oss-120b` through the existing Express API. All active staff can ask questions, with their current role and sale-assignment restrictions. It cannot change records, send reminders, execute SQL/code, or browse the internet.

## Local setup

1. Create a dedicated Groq project and server API key. Enable `openai/gpt-oss-120b`, configure project spending limits, and enable Zero Data Retention in [Groq Data Controls](https://console.groq.com/docs/your-data). Application limits count questions; they do not guarantee a monetary spending cap.
2. Run `npm.cmd run db:migrate` to inspect pending migrations. Using the configured migration administrator and the existing certificate instructions in DEPLOYMENT.md, apply with `npm.cmd run db:migrate -- --apply`. The additive assistant migration creates only `app.ai_usage` and grants the existing runtime role access. It does not alter financial records or routines.
3. In the root `.env`, set `GROQ_API_KEY` to the real key and `ENABLE_AI=true`. Keep `GROQ_MODEL=openai/gpt-oss-120b`. Never use a `VITE_` variable for this key.
4. Restart `npm.cmd run dev`. Sign in at `http://localhost:5173`, select **Ask Aero**, and ask a small question about a permitted record. Compare its verified cards and source links with the actual sale/customer page.
5. Keep `ENABLE_JOBS=false` and `ENABLE_EMAIL=false`. Hostinger, SMTP and scheduled jobs remain deferred.

Missing keys, disabled AI, unapplied assistant migrations and provider outages leave the application usable. No real Groq call is made by automated tests.

## Behavior and limits

- Defaults: 100 accepted questions per staff member per Karachi business date, 10 per clock minute, one active answer across all conversations. Counters and 65-second concurrency leases are atomic and survive application restarts. There is no automatic retry of paid provider calls. A provider failure after dispatch consumes one question; failures before dispatch are refunded.
- Answers have a 60-second deadline, six maximum record lookups (including initial context/help), 25 rows per list page, and a combined completion allowance of 4,096 tokens across planning and final output. Narrow large requests or ask for another page. Backend lookups use five-second statement timeouts.
- Conversations allow 20 questions, 4,000 characters each. Browser and server histories are in memory only. New chat, sign-out, refresh and idle expiry clear the visible chat. Page unload sends a best-effort server clear; server cleanup removes abandoned conversations after 30 idle minutes. Server restart also clears chats. No localStorage/sessionStorage transcript is written.
- The initial deployment assumes one Node process. Multiple processes need a shared ephemeral conversation store before scaling horizontally; database usage limits already coordinate across processes.
- Server context retains at most five previous exchanges for the next request, with a 60,000-character total history bound. Financial answers request fresh records; old answers are not authoritative figures.
- Role/activation and officer assignment changes invalidate conversations. Closing the panel preserves the conversation while navigating. Current-page context is opt-in and validated server-side.
- Sources are server-generated record links, never arbitrary model URLs. Verified cards contain database decimal strings. AI prose can still be incorrect: check the source record before acting.
- Automatic retrieval excludes CNIC, phone/email/address, cheque numbers, credentials, operational errors, and free-text notes/messages/reasons. Structured history dates, statuses and amounts are available. Do not paste sensitive information into questions.
- Dashboard totals retain floor/type scope; table status/search do not change totals. Alerts retain all-permitted-sale scope. Officers' totals include only assigned sales.

## Interfaces

All endpoints use existing session cookies and no-store responses. Non-GET requests require the existing CSRF token.

| Method and path                                     | Behavior                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /api/v1/assistant`                             | Availability, remaining daily questions and configured daily limit             |
| `POST /api/v1/assistant/conversations`              | Create an opaque conversation ID owned by the signed-in staff member           |
| `DELETE /api/v1/assistant/conversations/:id`        | Abort and clear that staff member's conversation                               |
| `POST /api/v1/assistant/conversations/:id/messages` | `{ requestId, message, context? }`; POST fetch stream using SSE `data:` frames |

Shared Zod contracts define dashboard/customer/sale context and `progress`, `delta`, `done`, `error` stream events. A completed answer includes sources, verified facts, retrieval time, scope and remaining allowance. Errors before streaming use the standard API error shape; streaming errors use an error event. Clients discard interrupted answer text and offer an explicit retry with a new request ID. Replaying a request ID within a conversation is rejected.

Logs contain request ID, latency, token usage and safe error categories. They contain no prompts, responses or retrieved records. `app.ai_usage` stores staff/date counters and temporary lease metadata only.

Implementation follows [Groq local tool calling](https://console.groq.com/docs/tool-use/local-tool-calling). The model's tool calls are sequential and validated in application code. Provider reasoning is excluded from responses.

## Verification

`npm.cmd test` runs financial and assistant integration tests using disposable PostgreSQL-compatible databases and mocked Groq responses. `npm.cmd run build` validates both production bundles. `npm.cmd run test:browser` covers responsive screenshots, both themes, accessibility, source navigation, context, session clearing, disabled/error states and cancellation. Use `-- --update-snapshots` only when reviewing an intentional visual change.

Before enabling AI, perform a controlled live test using an actual staff session and a securely configured Groq key. Provider connectivity, account quotas, Zero Data Retention and project spending controls require the Groq account owner to configure them.
