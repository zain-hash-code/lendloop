# LendLoop

**Borrow what you need. Lend what you don't.**

LendLoop is a neighbourhood tool-lending board. Neighbours list tools, ask to borrow them for a date range, and approve, decline or close loans. Notifications and overdue reminders run in n8n.

Built with Next.js (App Router), Clerk, Convex, n8n and TypeScript.

## What it does

- **Public page (`/`):** shows available tools by name and category only, with no owner details. It reads from Convex and has a "Sign in to lend or borrow" button that uses Clerk.
- **Dashboard (`/dashboard`, signed-in users only)** has these tabs:
  - **All tools:** availability status, a category filter and "Request to borrow" with a date range.
  - **My listings:** create, edit and delete your own tools (name, category, condition, description).
  - **My requests:** your borrow requests, with cancel for pending ones.
  - **Incoming requests:** approve or decline requests for your tools, and mark loans returned.
  - **Admin (admins only):** view all loans, remove any listing, and mark lenders as **Trusted Lender**.
- **Automation activity:** each loan shows its latest automation result, for example "Reminder sent 2 days ago" or "Notification failed today".

## Architecture

```
Browser (Next.js + Clerk)
   │  Clerk JWT
   ▼
Convex  ── queries / mutations ──► every function checks identity and role on the server
   │  mutation schedules an action (non-blocking)
   ▼
notify.sendLoanEvent ── HMAC-signed POST ──► n8n "Request notification" webhook
                                               ├─ verify signature (401 if invalid)
                                               ├─ drop duplicate eventIds
                                               └─ notify the user (mock log)

n8n "Overdue reminders" (daily cron)
   ├─ HMAC-signed GET  ──► Convex HTTP /n8n/overdue-loans
   ├─ send a reminder per loan (mock log)
   └─ HMAC-signed POST ──► Convex HTTP /n8n/reminder-status (idempotent write-back)

n8n "Error handler" ◄── set as the error workflow of both workflows
```

| Path | Purpose |
|---|---|
| `convex/schema.ts` | `users`, `tools`, `loans` and `automationEvents` tables, plus indexes |
| `convex/model.ts` | `requireUser` and `requireAdmin` helpers, input validation, date rules |
| `convex/tools.ts`, `convex/loans.ts`, `convex/users.ts` | App queries and mutations, with access control in each function |
| `convex/notify.ts` | Signed outbound webhook, with exponential-backoff retries |
| `convex/http.ts` | Signed inbound endpoints for n8n |
| `convex/automation.ts` | Minimal-field queries, plus the idempotent `recordEvent` |
| `convex/signing.ts` | HMAC-SHA256 signing and verification, with replay window and constant-time compare |
| `n8n/workflows/*.json` | Exported workflows, with no secrets in them |

## Roles and access control

Every access rule is enforced inside Convex functions, not only in the UI:

- **Identity:** `ctx.auth.getUserIdentity()` comes from the verified Clerk JWT. Each user is matched to a `users` row by `tokenIdentifier`.
- **Role storage:** the role is stored in Convex and is never read from the client. New users always start as `user`.
- **Admin promotion:** only an internal mutation, run from the CLI, can promote an admin, so no browser can call it:
  ```bash
  npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
  ```
- **Users:** can edit or delete only their own tools. They can approve, decline or mark returned only loans where they are the lender, and cancel only their own pending requests. Borrowing your own tool is rejected.
- **Admins:** can remove any listing, view all loans and set Trusted Lender. Admin queries call `requireAdmin` first.
- **Errors:** lookups that fail an ownership check return "not found" rather than revealing that a record exists.
- **Booking rules:** dates are validated on the server (no past starts, end after start, 30-day maximum). Overlap with approved loans is checked on request and checked again on approval.

## n8n integration

### Workflows

1. **Request notification** (`request-notification.json`): when a loan is created or changes status, Convex calls the webhook. The workflow verifies the signature, drops duplicates and notifies the right person. The lender hears about new or cancelled requests, and the borrower hears about decisions and returns.
2. **Overdue reminders** (`overdue-reminders.json`): runs daily at 09:00 UTC. It fetches overdue loans from Convex, sends each borrower a reminder and writes the reminder status back to Convex.
3. **Error handler** (`error-handler.json`): the error workflow for both of the above. It logs the workflow, execution link, failed node and message, so failed runs are visible.

### Security in both directions

- **Signatures:** every request in both directions is signed with HMAC-SHA256 over `"<timestamp>.<payload>"`. The headers are `X-LendLoop-Timestamp` and `X-LendLoop-Signature: v1=<hex>`. Receivers reject bad signatures and anything older than 5 minutes, and compare signatures in constant time.
- **Separate secrets:** each direction has its own secret. `LENDLOOP_TO_N8N_SECRET` covers Convex to n8n, and `N8N_TO_LENDLOOP_SECRET` covers n8n to Convex.
- **Where secrets live:** in Convex environment variables and in the n8n container environment. They are never in code or in the exported workflow JSON.
- **Body re-serialisation:** Convex sends compact JSON. The n8n Code node re-serialises the parsed body, which reproduces the signed bytes. If you put a proxy in front of n8n that rewrites JSON, switch the Webhook node to "Raw body" and verify the raw bytes instead.

### Reliability

- **Non-blocking notifications:** mutations schedule the notification action instead of calling n8n inline, so users never wait on n8n.
- **Outbound retries:** failed calls are retried with exponential backoff, 5 attempts over about 7.5 minutes. Every failure is recorded in `automationEvents` and shown on the loan.
- **Idempotency:**
  - Request notifications use `eventId = loan:<id>:<status>`. Convex writes each key once, and n8n keeps recently seen ids in workflow static data.
  - Reminder write-backs are keyed `reminder:<loanId>:<date>`, so a retried POST is acknowledged as `duplicate: true` and never creates a second record.
- **n8n retries:** the HTTP nodes retry 4 times, 5 seconds apart. Anything still failing goes to the error workflow.

## Data minimisation

- **Public page:** returns only `name` and `category`. Who owns what is never exposed publicly.
- **Webhook payloads:** carry only the event id, status, tool name, dates and the recipient's first name and email. There are no user ids, phone numbers or other users' data.
- **Overdue endpoint:** returns only loan id, tool name, due date and the borrower's first name and email.
- **Signed-in views:** show other people by first name only. Emails are never shown in the UI, including the admin user list.
- **Logs:** automation detail strings are truncated to 300 characters.

## Local setup

**Prerequisites:** Node 20+, Docker, a Clerk application and a Convex account.

1. **Install the app:**
   ```bash
   npm install
   cp .env.example .env.local     # fill NEXT_PUBLIC_CONVEX_URL and the Clerk keys
   ```
2. **Clerk:** create a JWT template named **convex**: Dashboard, then JWT Templates, then the Convex preset. Copy its Issuer URL.
3. **Convex:** start it with `npx convex dev`. This creates the deployment and generates `convex/_generated`. Then, in the Convex dashboard, set these environment variables:
   - `CLERK_JWT_ISSUER_DOMAIN`: the issuer URL from step 2
   - `N8N_REQUEST_WEBHOOK_URL`: for example `http://host.docker.internal:5678/webhook/lendloop-loan-events`, or a tunnel URL when Convex is in the cloud
   - `LENDLOOP_TO_N8N_SECRET` and `N8N_TO_LENDLOOP_SECRET`: generate each with `openssl rand -hex 32`
4. **Next.js:** start the app with `npm run dev` and open http://localhost:3000.
5. **n8n:**
   ```bash
   cp .env.example .env    # set the two secrets and LENDLOOP_CONVEX_SITE_URL (https://<deployment>.convex.site)
   docker compose up -d    # n8n at http://localhost:5678
   ```
   Then, in n8n:
   - Import the three files in `n8n/workflows/`.
   - Open **Error handler**, copy its workflow id, and set it as the Error workflow in the settings of both other workflows. The exported JSON has a `REPLACE_WITH_ERROR_WORKFLOW_ID` placeholder.
   - Activate **Request notification** and **Overdue reminders**.
   - Convex in the cloud can't reach `localhost`. Expose n8n with a tunnel (for example `cloudflared` or `ngrok`) and use that URL in `N8N_REQUEST_WEBHOOK_URL`.
6. **First admin:** sign in once, then run the `users:setRole` command shown above.

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL` | `.env.local` | Convex client URL |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | `.env.local` | Clerk |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | Validates Clerk JWTs |
| `N8N_REQUEST_WEBHOOK_URL` | Convex env | n8n webhook for loan events |
| `LENDLOOP_TO_N8N_SECRET` | Convex env and n8n env | Signs Convex to n8n requests |
| `N8N_TO_LENDLOOP_SECRET` | Convex env and n8n env | Signs n8n to Convex requests |
| `LENDLOOP_CONVEX_SITE_URL` | n8n env | Base URL of the Convex HTTP actions (`.convex.site`) |

## What I'd change for production

- **Real notifications:** replace the mock log nodes with email, Slack or Discord nodes using n8n credentials. Add per-user notification preferences and unsubscribe links.
- **Lasting dedupe:** move n8n's dedupe store from workflow static data to a database such as Postgres or Redis so it survives n8n restarts. Run n8n in queue mode with Postgres, behind TLS.
- **Webhook protection:** put the n8n webhook behind an allowlist or private network as well as the HMAC check. Rotate both secrets on a schedule, and support two active secrets during rotation.
- **Admin auditing:** add an audit-log table for admin actions (removals and Trusted Lender changes). Consider Clerk Organizations or a roles table if more roles are needed.
- **Scale:** paginate listing and loan queries, and denormalise availability onto `tools` so the public page doesn't need a per-tool loan lookup.
- **Loan edge cases:** handle timezones per neighbourhood instead of UTC days, and let both parties confirm a return.
- **Testing and monitoring:** add tests with `convex-test` for access-control and booking rules, end-to-end tests for the main flows, and alerting on `automationEvents` failures.

## AI use

This code and documentation were written with the help of an AI assistant, which the assignment allows.
