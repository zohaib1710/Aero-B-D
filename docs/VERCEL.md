# Deploy Aero Group to Vercel from GitHub

This repository supports one Vercel project serving the React frontend and Express API on the same HTTPS origin. Supabase continues to hold the database and Auth accounts. No migration or database import runs during deployment.

Use a plan eligible for commercial use. [Vercel Hobby is restricted to personal, non-commercial use](https://vercel.com/docs/plans/hobby).

## 1. Publish the current code to GitHub

The configured repository is `zohaib1710/Aero-B-D`; the local branch is `zohaib`. Use VS Code Source Control to review, commit and push the application changes, including the new `api/` entry, `vercel.json`, `package-lock.json` and font assets. The current work includes previous application updates as well as deployment configuration.

Keep `.env`, `artifacts/`, `backups/`, staff-password files and encryption keys out of Git. They are ignored. `.vercel/` is also ignored. Do not upload local backup or credential files through Vercel.

In the existing Vercel project's **Settings → Git**, connect this repository. Set its Production Branch to the branch containing the reviewed release, or merge that release into the existing production branch. Pushing `zohaib` does not update production if Vercel is watching another branch.

## 2. Set the project build options

Use the repository root, not `apps/web` or `apps/api`.

| Setting          | Value                  |
| ---------------- | ---------------------- |
| Root Directory   | Repository root (`.`)  |
| Framework Preset | Other                  |
| Node.js          | 24.x                   |
| Install Command  | `npm ci --include=dev` |
| Build Command    | `npm run build`        |
| Output Directory | `apps/web/dist`        |

The root `vercel.json` records these build commands and routes `/api/*`, `/health` and `/ready` to `api/index.js`. Static frontend files are served by Vercel; React routes fall back to `index.html`. The adapter exports Express without starting a listener and attaches the PostgreSQL pool to Vercel's lifecycle helper. PDF fonts and logo files are explicitly included in the function. [Configuration reference](https://vercel.com/docs/project-configuration/vercel-json), [pool lifecycle reference](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package#attachdatabasepool).

## 3. Configure production environment variables

Open **Settings → Environment Variables**. Add these for **Production**, using the existing secure values where indicated. Do not paste credentials into GitHub, chat, browser code or any variable beginning with `VITE_`.

| Variable                    | Value                                                                       |
| --------------------------- | --------------------------------------------------------------------------- |
| `NODE_ENV`                  | `production`                                                                |
| `APP_URL`                   | Exact canonical HTTPS production origin, e.g. `https://aero-b-d.vercel.app` |
| `DATABASE_URL`              | Existing Supabase **session-pooler** connection using `aero_runtime`        |
| `DATABASE_SSL`              | `true`                                                                      |
| `DATABASE_CA_CERT`          | Optional override; normally leave unset to use the bundled Supabase CA      |
| `DATABASE_POOL_MAX`         | `2` initially, per function instance                                        |
| `SUPABASE_URL`              | Existing Supabase project URL                                               |
| `SUPABASE_ANON_KEY`         | Existing publishable/anon key                                               |
| `SUPABASE_SERVICE_ROLE_KEY` | Existing server-only service-role key                                       |
| `COOKIE_SIGNING_SECRET`     | Existing strong secret of at least 32 characters                            |
| `TRUST_PROXY_HOPS`          | `1` for this direct Vercel deployment; reassess if adding another proxy     |
| `ENABLE_JOBS`               | `false` initially                                                           |
| `ENABLE_EMAIL`              | `false` initially                                                           |
| `ENABLE_AI`                 | `false` initially                                                           |
| `JOB_SECRET`                | Existing strong job secret if configuring scheduled processing              |

`APP_URL` must match the address staff actually open. Production does not allow localhost aliases or arbitrary Vercel preview domains. Choose one canonical domain and redirect any alternatives to it.

Supabase database connections now use the bundled public CA in `certs/supabase-root-2021.crt`. Vercel functions and release archives include it. Leave `DATABASE_CA_CERT` unset to use this verified certificate; remove an old incorrect value from Vercel before redeploying. If Supabase supplies a different CA in future, use its full PEM text as an explicit override. Actual multiline text and literal `\n` separators are supported. A Windows `NODE_EXTRA_CA_CERTS=C:\...` path will not exist on Vercel. Certificate verification stays enabled, and connection-URL SSL options cannot replace the application's TLS policy.

Do not add migration-administrator credentials (`MIGRATION_TARGET_URL`), backup keys or test-login files. Production needs only the runtime database role. Keep production credentials out of Preview deployments; use an isolated Supabase project and the preview's own exact origin if preview testing is required.

`NODE_ENV` must be `production`: otherwise session cookies are not marked `Secure`, production startup checks are skipped and the frontend is built in development mode. The install command includes development dependencies because the build tools are among them and npm would otherwise omit them in production mode. Do not import a local `.env` file into Vercel.

## 4. Update Supabase Auth URLs

In Supabase **Authentication → URL Configuration**, set **Site URL** to the same production origin as `APP_URL`. Add these exact allowed redirect URLs using your real domain:

```text
https://aero-b-d.vercel.app/api/v1/auth/confirm
https://aero-b-d.vercel.app/reset-password
```

Retain explicit local-development redirects if still needed. Keep public registration disabled and the Data API off. This does not recreate staff accounts or move data. [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls).

## 5. Deploy and check

After saving settings and environment variables, use **Deployments → Redeploy** for the reviewed production commit, or push to the configured Production Branch. Environment edits require a new deployment.

Open `/health` and `/ready` on the production domain: both should return HTTP 200 and `ok: true`. Check `/api/v1/auth/csrf` returns JSON, not the React HTML page. Sign in, refresh a customer/sale deep link, check a forbidden record as an officer, download a receipt and an application packet, and check the logo and joined Urdu text. Test password recovery using an actual authorized mailbox before relying on it.

The project has nine applied Supabase migrations as recorded in [application packet setup](APPLICATION-PACKETS.md). This deployment does not rerun them. Vercel's live build, function routing and external Auth/SMTP delivery still need to pass these checks on the actual project; local build success does not establish live deployment success.

## Optional features after the first successful deployment

SMTP: configure the existing `SMTP_*` variables and test Hostinger sender authorization before setting `ENABLE_EMAIL=true`. Auth email SMTP is configured separately in Supabase.

Jobs: retain Supabase Cron rather than introducing another scheduler. Point its Vault `aero_app_url` at the new canonical origin, preserve the matching job secret, then enable jobs only when ready. The existing POST endpoints `/api/v1/internal/nightly` and `/api/v1/internal/dispatch` remain authenticated. If Vercel Deployment Protection covers production, external job requests also need a configured [automation bypass](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation); do not put bypass secrets into public URLs or logs. The function timeout is 120 seconds, allowing the current bounded processing budgets.

AI: keep it disabled for the first deployment. Conversation memory is currently process-local and cannot be assumed to persist across function instances. A shared conversation store is needed before promising continuous conversations on Vercel.

Review function duration and export response limits against your actual reports. PDFKit already streams PDFs; very large exports must be tested on the deployed function. Vercel does not provide a persistent local filesystem for application data. [Function limits](https://vercel.com/docs/functions/limitations).

## Preparation verified locally

The production build and formatting checks passed. The Vercel entry was exercised locally in production mode against the existing runtime database with jobs, email and AI disabled: health/readiness returned HTTP 200, secure cookies and exact-origin checks passed, and the database connected using PEM certificate text without a local `NODE_EXTRA_CA_CERTS` path. No database writes were made. This does not validate the deployed Vercel function bundle or replace the live checks above.

The existing public site was checked before deployment preparation: `/` returned the older “Shop Recovery Module” title, `/health` returned 200, `/ready` returned 404 and `/api/v1/auth/csrf` returned 401. The new release has not been published by these local checks.

## Common deployment errors

- **Sale preview reports `42501` / permission denied for `terms_versions`:** deploy the readiness-query correction. Immutable terms are read with plain SELECT; requesting a row lock unnecessarily requires UPDATE permission. Keep historical terms read-only rather than granting UPDATE. The fix requires no migration or database-grant change.
- **`ERR_REQUIRE_ESM` from Fontkit in `urdu.js`:** deploy the fix using a native ESM `openSync` import. Fontkit 3 cannot be loaded through `createRequire` on Vercel, even when local Node accepts it. Commit the renderer, API package and lockfile changes, then deploy the new commit rather than redeploying the older broken commit.
- **Production requires `COOKIE_SIGNING_SECRET`:** add the existing strong secret (32+ characters) to the project's Production environment and redeploy. Do not hardcode it or generate a different value on each request.
- **Request origin is not allowed:** use the canonical domain and set `APP_URL` to its exact HTTPS origin, then redeploy.
- **`SELF_SIGNED_CERT_IN_CHAIN`:** deploy the bundled-CA fix and remove any incorrect `DATABASE_CA_CERT` override. Keep `DATABASE_SSL=true`; do not disable certificate verification.
- **`ERR_ERL_FORWARDED_HEADER`:** deploy the custom authentication rate-limit key. On Vercel it uses the validated platform client-IP header; other hosts use Express's configured proxy trust. Raw client-supplied `Forwarded` values cannot change the key. This validation warning is logged rather than being a guaranteed login rejection; inspect the login response and `/ready` for other failures.
- **404 or HTML from `/api/v1/auth/csrf`:** use repository-root deployment and the committed `vercel.json`/`api/index.js`, rather than a frontend-only project.
- **500 / missing configuration:** check Production environment variables and the function logs; never copy logged secrets into issues.
- **Missing PDF font or logo:** confirm the deployed commit includes the assets and `includeFiles` configuration.
- **Latest changes absent:** confirm the deployed commit and Production Branch, then redeploy that commit.
