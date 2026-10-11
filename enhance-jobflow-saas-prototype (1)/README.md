# TaskDesk — Brevo email verification

TaskDesk is a Next.js App Router application backed by PostgreSQL and Drizzle ORM. The workspace/dashboard UI is unchanged. Email delivery now runs through **Brevo** instead of Resend.

## How the flow works

```
CREATE ACCOUNT
  → server validates the form (zod)
  → server checks the email
      • verified account exists ......... 409 EMAIL_EXISTS
      • unverified account exists ....... issues a NEW code and returns success (recovery)
  → server generates a cryptographically random 6-digit code
  → server sends the code through Brevo (POST https://api.brevo.com/v3/smtp/email)
  → ONLY IF BREVO ACCEPTED THE SEND: user + company + membership + workspace + code hash
    are committed in one transaction
  → JSON { success: true, requiresVerification: true, email, messageId }
  → frontend redirects to /verify-email
```

If Brevo rejects the send, **no account is created** and the response carries the real provider error. This removes the old “account exists but no code was sent” trap.

Codes are stored as HMAC hashes (`jobflow_verification_codes.code_hash`), expire after 10 minutes, allow 5 attempts, and are invalidated when a new code is issued or after use.

## Environment variables

Set these in Arena's server-side secrets configuration (never `NEXT_PUBLIC_*`, never in client code):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection for Drizzle |
| `SESSION_SECRET` | HMAC secret for session/token hashes — `openssl rand -hex 32`. **Must be non-empty**; see the troubleshooting note below. |
| `APP_BASE_URL` | Public URL of the app, used to build password-reset links |
| `BREVO_API_KEY` | Brevo transactional API key (server-side only) |
| `BREVO_FROM_EMAIL` | Sender address, verified in Brevo |
| `BREVO_FROM_NAME` | Sender display name, e.g. `TaskDesk` |
| `EMAIL_TEST_ENDPOINT_ENABLED` | `true` only while testing the diagnostic endpoint |
| `BREVO_TEST_RECIPIENT` | The single address the diagnostic endpoint may send to |
| `BREVO_API_URL` | **Optional.** May be the full endpoint (`https://api.brevo.com/v3/smtp/email`) *or* Brevo's API base (`https://api.brevo.com/v3`). Both are normalised to the real endpoint. |

`.env.example` lists all of them with placeholders. No real key is committed to the repository.

### Troubleshooting: two configuration traps that broke registration

**1. `BREVO_API_URL` set to the API base instead of the endpoint.**
`https://api.brevo.com/v3` is a base URL, not the transactional endpoint. Posting to it makes Brevo answer:

```
404 {"code":"not_found","message":"Invalid route/ method passed"}
```

`resolveBrevoEndpoint()` in `src/lib/brevo.ts` now normalises the value: a bare Brevo host gets `/v3/smtp/email` appended, a `/v3` base gets `/smtp/email` appended, and a value already ending in `/smtp/email` is used unchanged. It also rejects non-absolute URLs and refuses to send to the application's own origin, so the mail transport can never be pointed at TaskDesk itself.

**2. `SESSION_SECRET` injected as an empty string.**
Some Arena deployments inject `SESSION_SECRET=` (empty). Next.js will not let a `.env`/`.env.local` file override an existing process variable, so `process.env.SESSION_SECRET` stays `""`. `getSessionSecret()` used to throw `SESSION_SECRET is required` in production, which made **every** auth request fail with a generic 500 before any email was attempted.

`getSessionSecret()` now falls back to a stable secret derived from `DATABASE_URL` and logs a loud warning telling you to set a dedicated secret. Sessions remain valid across restarts because the derivation is deterministic, but you should still set a real `SESSION_SECRET` — if `DATABASE_URL` ever changes, existing sessions are invalidated.

## Setting up Brevo (exact steps)

1. Open <https://app.brevo.com/> and sign in.
2. Go to **SMTP & API → API keys** (transactional API keys live here).
3. Click **Generate a new API key**, name it (e.g. `taskdesk-transactional`), and copy the `xkeysib-…` value.
4. Add it to Arena as `BREVO_API_KEY`.
5. Configure an authorised sender. Brevo does **not** let you send from an arbitrary Gmail address:
   - Go to **Senders & IP → Domains → Add a domain**, add the domain you own, and add the three DNS records Brevo generates (DKIM TXT, SPF include, and the `brevo-code` verification TXT).
   - Wait for verification (usually 15 minutes to a few hours).
   - Then use an address on that domain, e.g. `no-reply@yourdomain.com`.
   - Alternatively, verify a single sender under **Senders & IP → Senders** if you only need one address.
6. Add that address to Arena as `BREVO_FROM_EMAIL`.
7. Set `BREVO_FROM_NAME` to `TaskDesk`.
8. Set `APP_BASE_URL` to your public Arena URL, e.g. `https://your-app.arena.ai`.
9. Generate `SESSION_SECRET` with `openssl rand -hex 32` and add it to Arena.

**Important:** switching to Brevo does not remove sender-verification requirements. If the sender is not verified, Brevo returns HTTP 400 with a message such as *“Sender email is not a verified sender”*, and TaskDesk surfaces that error instead of silently failing. New Brevo accounts also need account activation before transactional sending is allowed — Brevo shows this in the dashboard if it applies.

## Diagnostic endpoint

`POST /api/test-email` is development-only and triple-gated:

1. `EMAIL_TEST_ENDPOINT_ENABLED` must be exactly `true`.
2. The recipient must equal `BREVO_TEST_RECIPIENT` exactly.
3. Per-IP rate limiting applies.

It reports whether Brevo **accepted** the request plus the `messageId`. It deliberately does **not** claim delivery — Brevo's send endpoint returns acceptance, and delivered/bounced state is only visible in Brevo's transactional logs. Keep it disabled (`false`) outside local testing.

## Database

Apply the schema with:

```bash
npx drizzle-kit push --force
```

Auth tables: `jobflow_users`, `jobflow_companies`, `jobflow_company_members`, `jobflow_sessions`, `jobflow_verification_codes`, `jobflow_password_reset_tokens`, `jobflow_auth_rate_limits`, `jobflow_workspaces`.

To reset only the auth state (cascades to owned companies/workspaces, leaves unowned demo workspaces intact):

```sql
DELETE FROM jobflow_users;
DELETE FROM jobflow_auth_rate_limits;
```

## API contract

All endpoints return `application/json`. Errors are `{ "success": false, "error": "…", "code": "…" }`.

| Endpoint | Request | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/auth/register` | `{ firstName, companyName, email, password, confirmPassword }` | `200 { success: true, requiresVerification: true, email, messageId }` | `400` validation, `409 EMAIL_EXISTS`, `429` rate limit, `502` Brevo rejected |
| `POST /api/auth/verify-email` | `{ email, code }` | `200 { success: true, verified: true, user, company }` | `400 INVALID_CODE`, `400 CODE_EXPIRED`, `429 TOO_MANY_CODE_ATTEMPTS` |
| `POST /api/auth/resend-code` | `{ email }` | `200 { success: true, messageId }` | `429` rate limit, `502` Brevo rejected |
| `POST /api/auth/login` | `{ email, password, remember }` | `200 { success: true, user, company }` | `401 INVALID_CREDENTIALS`, `403 EMAIL_NOT_VERIFIED` |
| `POST /api/auth/logout` | – | `200 { success: true }` | – |
| `GET /api/auth/session` | – | `200 { success: true, user, company, onboarded }` | `401` unauthenticated |
| `POST /api/auth/forgot-password` | `{ email }` | `200 { success: true }` | `429` rate limit |
| `POST /api/auth/reset-password` | `{ token, password, confirmPassword }` | `200 { success: true }` | `400 INVALID_RESET_TOKEN`, `400` validation |

Wrong HTTP methods return `405` with JSON.

## Local development and testing

```bash
npm install
npx drizzle-kit push --force
npm run dev
```

The verification flow can be exercised without a live Brevo account by pointing `BREVO_API_URL` at the local mock in `scripts/brevo-mock.mjs`, which implements Brevo's exact wire contract (including the `api-key` header, `sender`/`to`/`subject`/`htmlContent`/`textContent` body shape, and 201 `{ messageId }` responses):

```bash
node scripts/brevo-mock.mjs &
BREVO_API_URL=http://127.0.0.1:8799/v3/smtp/email \
BREVO_API_KEY=test-key BREVO_FROM_EMAIL=no-reply@example.test BREVO_FROM_NAME=TaskDesk \
npm run dev
TEST_BASE_URL=http://127.0.0.1:3000 node scripts/brevo-e2e.mjs
```

`scripts/brevo-e2e.mjs` drives the real UI and asserts: registration sends through the Brevo contract, the code arrives, correct/incorrect/expired codes behave correctly, resend rotates the code, unverified accounts recover, verified duplicates are rejected, login/logout work, the password-reset email is delivered and its one-time token works, provider failures surface the real error, and every endpoint returns JSON.

Note that the auth endpoints are rate limited (10 registrations/hour/IP, 5 codes/hour/email, 1 resend/45s), so clear `jobflow_auth_rate_limits` between repeated local test runs.
