# LEN_DEN — Money, made clear

LEN_DEN is a calm, people-first money manager. Its foundation includes the
Supabase client, session-aware authentication, database schema, row-level
security policies, and authenticated people management.

## Run locally

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. Other project commands:

```sh
npm run build
npm run lint
npm run preview
```

`npm run lint` uses Oxlint for a quick static pass. This repository does not currently include a dedicated automated unit-test runner, so UI and database flows must still be validated in the browser with a configured Supabase project.

## Routes

- `/dashboard` — Protected account dashboard
- `/people` — Protected people list, search, filters, profile editing, and
  read-only financial summaries/history
- `/people/:personId` — Protected person profile and activity history
- `/money-lent`, `/money-borrowed` — Protected financial ledgers with
  transaction entry, payment recording and history, filters, and balance summaries
- `/my-finances` — Protected personal income, expenses, budgets, savings goals,
  financial overview, and PDF/Excel-compatible CSV reports; separate from lending
  and borrowing
- `/transactions` — Protected combined lent and borrowed transaction history
- `/reminders` — Protected reminder management, scheduling, message history, and delivery status
- `/settings` — Protected account profile and logout
- `/login`, `/signup`, `/forgot-password`, `/reset-password` — Public auth flow
- `/demo` and `/demo/*` — Separate, non-persistent Phase 1 sample-data preview

The root `/` redirects to `/dashboard`. Unauthenticated users are returned to
the login page, and the originally requested internal URL is restored after
successful login.

## Progressive web app and offline access

LEN_DEN includes a standalone web app manifest and a Workbox service worker.
On supported browsers, install it from the browser's install prompt or menu;
on iOS, use Safari's Share → Add to Home Screen. Production hosting must use
HTTPS (localhost is also a secure context).

The signed-in workspace checks outstanding transactions for due dates the
following day. The notification bell offers a WhatsApp message preview for each
one; the user must review the message, confirm they have permission to contact
the person, and choose to open WhatsApp or send an approved template. It never
sends a WhatsApp message automatically. Optional browser notifications require
the user to enable notification permission and are checked while LEN_DEN is
open. Background alerts while the app is closed require a separate push
notification service.

The service worker precaches the built HTML, JavaScript, styles, icons, and
other generated static assets. It serves the app shell for in-scope page
navigations so installed users can open and refresh app routes offline. It
does not cache Supabase API responses, credentials, or authentication tokens.
Protected pages still use the existing authentication guard; private records
and pending changes remain in the account-scoped IndexedDB database and are
never copied into Cache Storage. The existing foreground sync engine resumes
when connectivity returns.

When a new version is available, LEN_DEN asks before activating it. The update
control is paused while this account is actively synchronizing; service-worker
cache updates do not clear IndexedDB or its queued records. Offline access to
authenticated pages requires a previously established, still-valid local
session and whatever account records have already been stored on that device.

## Project structure

```text
src/
  components/
    auth/           Auth frame and protected/public route guards
    layout/          Responsive app shell, sidebar, and navigation
    pwa/             Install, offline readiness, and safe update prompts
    people/          People list and add/edit form
    transactions/    Lending, borrowing, and payment management UI
    ui/              Reusable buttons, cards, fields, and modal
  contexts/          Central Supabase auth/session provider
  data/              Clearly labeled demo data
  hooks/             useAuth and people data hooks
  lib/                Supabase client and currency formatting
  pages/             Dashboard, person profile, workspace, auth, and My Finances screens
  services/           Auth, profile, people, and financial data services
  types/              Database, people, financial, and layout types
  App.tsx            Route definitions
  main.tsx           React entry point and router provider
  styles.css         Tailwind import and responsive design system
supabase/
  migrations/        Versioned schema, constraints, and RLS policies
public/
  favicon.svg        LEN_DEN logo mark
  lenden-logo.png    Supplied transparent full logo for site branding
  lenden-mark.png    Logo symbol used by the browser favicon
  pwa-icon.svg       LEN_DEN logo mark for the app shell
  pwa-192.png        LEN_DEN install icon at 192 pixels
  pwa-512.png        LEN_DEN install icon at 512 pixels
  apple-touch-icon.png  LEN_DEN iOS home-screen icon
```

## Foundation

Built with React, TypeScript, Vite, Tailwind CSS v4, React Router, and Lucide
React. The interface uses Nepali rupees (`रु`) with English numerals and a
Nepal-inspired red, blue, and white palette.

## Supabase configuration

Copy `.env.example` to `.env` and set `VITE_SUPABASE_URL` and either
`VITE_SUPABASE_ANON_KEY` or `VITE_SUPABASE_PUBLISHABLE_KEY` from Supabase
Dashboard → Project Settings → API. Both browser-safe key names are supported;
if both are set, `VITE_SUPABASE_ANON_KEY` takes precedence. The anon/publishable
key is intended for browser use with RLS enabled. Never put a `service_role` or
other secret key in a `VITE_` variable. Restart Vite after editing `.env`.
Until real project values are added, the login and signup pages explain that
configuration is missing and protected pages remain inaccessible. No
credentials are stored in the repository.

### Email and password sign-in

LEN_DEN signup and login use email and password; Google sign-in is not required.
Supabase currently requires email confirmation for this project. To let new
users sign in immediately after creating an account, open Supabase Dashboard →
Authentication → Providers → Email and turn off **Confirm email**. This is a
project-level Auth setting and cannot be changed safely from the browser app.
With confirmation disabled, signup creates a session and sends the user
straight into the app. The separate `/demo` preview remains available without
an account and uses sample data only.

### Tab-scoped sessions and passkeys

Authenticated sessions are stored in browser `sessionStorage`: refreshing an
open tab keeps the user signed in, while separate tabs normally have separate
sessions. Browsers may copy storage when duplicating a tab or restore it when
reopening a previous session, so exact close/reopen behavior depends on browser
settings. Signing out still ends the session immediately.

Users can add, rename, and remove passkeys in Settings, and sign in with a
passkey from the login page. A device authenticator may ask for biometrics,
the device screen-lock PIN, or another available verification method; the app
does not require or collect biometric data. Passkeys require a secure origin
(HTTPS in production) and project-side Supabase Auth passkey/WebAuthn
configuration. In Supabase, enable passkey authentication and set the RP ID,
display name, and allowed website origins to match the deployed site. The
production domain is deployment-specific and must not be copied from the local
development URL.

## Database migrations

The initial schema and RLS policies are in
`supabase/migrations/20261109000000_initial_schema.sql`.
`supabase/migrations/20261109130000_legacy_schema_compatibility.sql` upgrades
older installations. People-management summaries and
financial-history-preserving person deletion are added by
`supabase/migrations/20261109140000_people_management.sql`. Money management,
payment safeguards, and account-scoped ledger queries are added by
`supabase/migrations/20261109150000_money_management.sql`.
`supabase/migrations/20261109160000_payment_management.sql` adds payment
editing, audit history, stable receipt numbers, and secure payment functions.
`supabase/migrations/20261109170000_whatsapp_reminders.sql` adds reminder
scheduling, opt-in preferences, message history, and webhook event storage.
`supabase/migrations/20261109180000_indexeddb_sync.sql` adds account-scoped
deletion tombstones and guarded synchronization functions for financial and
message records. Apply all migrations in order before enabling synchronization.
`supabase/migrations/20261115100000_my_finances.sql` adds separate personal
income and expense records, recurring schedules, category budgets, savings
goals, goal contributions, and owner-scoped policies. It does not modify
lending or borrowing transactions or payments. The browser's IndexedDB schema
is upgraded independently and preserves existing local records.
The migrations create:

- `profiles` — Auth-linked name, phone, and avatar details
- `people` — A user's contacts
- `transactions` — Lent/borrowed records and dates
- `payments` — Payments attached to a same-owner transaction
- `reminders` — Reminders tied to a same-owner person and optional transaction
- `user_settings` — Currency and language preferences
- `personal_finance_entries` and `personal_finance_recurring_rules` — Separate
  personal income/expense records and deduplicated recurrence schedules
- `personal_finance_budgets`, `savings_goals`, and
  `savings_goal_contributions` — Category budgets and savings progress that do
  not count as expenses

It also adds UUID keys, timestamps, indexes, amount/date checks, enums, foreign
keys, updated-at triggers, and a trusted Auth signup trigger that creates the
profile and default NPR settings.

Apply with the Supabase CLI:

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

Alternatively, review and run all migrations in order in the Supabase SQL
Editor. Apply them only to the intended project.

### Row-level security

RLS is enabled on every user-owned table. Policies scope reads and mutations
to `auth.uid()`; inserts and updates also check ownership. Reminder rules and
per-person/per-transaction preferences are owner-scoped. Message history is
read-only to authenticated clients, and webhook event records are inaccessible
to client roles.
Profile access is restricted to the matching Auth user ID, with no profile
delete grant. Composite foreign keys enforce that related people and
transactions belong to the same user. The people summary RPCs run as the
authenticated invoker and also scope data to `auth.uid()`. Existing financial
transactions prevent deletion of their person profile. Transactions with
payment history cannot be deleted, payment totals cannot exceed transaction
amounts, and transaction amount edits cannot reduce principal below recorded
payments. Payment creation, editing, and deletion are restricted to
owner-checked database functions; direct client writes are revoked. Those
functions lock the transaction while validating balances and preserve payment
change snapshots in `payment_audit`. Receipt numbers are generated in the
database, remain attached to their payment, and are not regenerated when a
receipt is reopened. The browser guards are for navigation only—the database
policies, functions, and constraints are the authorization and financial-
integrity boundary.

### WhatsApp and reminders

The `/reminders` page supports reminder CRUD, preview/edit, manual WhatsApp
click-to-chat, official WhatsApp template sends, delivery history, and opt-in
automation rules. Manual click-to-chat is only recorded as initiated; it is not
proof that WhatsApp sent or delivered a message. The message preview requires
the user to confirm they have permission to contact the recipient. Automatic
reminders require the official API, approved templates, an enabled timing rule,
and explicit opt-in for both the person and transaction. New person and
transaction preferences default to disabled. Completed transactions and opted-
out people are skipped, and outstanding balances are recalculated before send.

Apply the Phase 6 migration before opening the reminder-management or messaging
sections. Deploy the three Edge Functions with Supabase CLI:

```sh
npx supabase functions deploy send-whatsapp
npx supabase functions deploy process-reminders
npx supabase functions deploy whatsapp-webhook
```

The checked-in `supabase/config.toml` disables the gateway's default JWT check
for these three functions. Each function performs its own authorization:
authenticated user-token checks, the reminder cron secret, or Meta's webhook
signature. Keep those checks and server-only secrets configured before deploying.

Set server-only secrets using `npx supabase secrets set NAME=value`. Required
secrets are `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`,
`WHATSAPP_GRAPH_API_VERSION` (for example, the current supported `vNN.N`),
`WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`,
`REMINDER_CRON_SECRET`, `APP_ORIGIN`, and all six template names for each
language enabled. Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Never copy server-only secrets
into the browser `.env` or any `VITE_` variable. `.env.example` contains names
and blank placeholders only.

Create and get approval for WhatsApp Business templates in Meta before
configuring their names. Every template body must include the exact final
footer `By LEN_DEN Money Manager` and positional body variables in this order:

| Template | Body variables |
|---|---|
| `money_lent` / `money_borrowed` | Person, amount, description, transaction date, due date, balance |
| `payment_received` / `payment_paid` | Person, payment amount, payment date, total paid, remaining balance, receipt reference |
| `upcoming_reminder` | Person, description, balance, original amount, due date |
| `overdue_reminder` | Person, description, balance, due date, overdue days |

Set each `WHATSAPP_TEMPLATE_<TYPE>_<LANGUAGE>` secret to the approved template
name; all six names are required for that language to be offered for API sends.
Configure Meta's webhook callback to the deployed
`/functions/v1/whatsapp-webhook` endpoint, subscribe to message status updates,
and use the Meta app secret and verification token above. The webhook validates
`X-Hub-Signature-256` and processes sent/delivered/read/failed statuses.

For scheduled processing, configure Supabase Cron or another trusted scheduler
to POST to `/functions/v1/process-reminders` and send the
`x-reminder-cron-secret` header. Schedule it frequently enough for the
configured reminder times. The worker uses each rule's timezone (default
`Asia/Kathmandu`), processes due reminders, retries failures up to five times,
and deduplicates reminder creation. A deployed function alone does not schedule
itself; the cron job must be configured separately. The app can verify that the
cron secret exists, but cannot verify that an external cron job is running.

The official API implementation sends approved templates only; free-form
messages are not used to bypass Meta's customer-service-window or template
rules. Without API configuration, manual WhatsApp opens a `wa.me` link with
the user-reviewed message. No real WhatsApp delivery, webhook, or scheduled
send is verified until the project is configured, deployed, and tested with
approved business credentials and a consenting test recipient.

### Payments and receipts

The authenticated money ledgers provide a reusable form for recording
payments received against lent transactions or paid against borrowed
transactions. Payment history can be searched, filtered, sorted, edited, and
deleted with confirmation. Balances are calculated from saved numeric payment
records in Supabase; client forms are not the integrity boundary. Each saved
payment receives one unique receipt number and supports PDF preview, download,
and print. Receipts are generated on demand from saved payment data and are
not stored in public storage. The current PDF uses jsPDF's built-in fonts,
which support English but do not cover Nepali/Devanagari glyphs.

### Offline data

Authenticated profile/settings, people, transactions, payments and audit
records, reminders, message history, and reminder preferences are cached in
the browser's versioned IndexedDB database (`len-den-local`, schema version 3).
Cached records and pending work are scoped to their authenticated user.
Supported changes made offline are queued and synchronized when the app starts
online, connectivity returns, authentication succeeds, or the user selects
Sync Now. The sync control shows pending, failed, and conflict counts; failed
records can be retried, and financial conflicts require an explicit choice.
Stable record IDs and payment idempotency keys protect retries against duplicate
financial records. Deletions use server tombstones, while protected payment
history cannot be deleted. Conflict choices are written to an account-scoped,
read-only audit table. Demo records remain separate and are never queued or
uploaded.

Synchronization requires migration
`20261109180000_indexeddb_sync.sql` to be applied to the Supabase project.
IndexedDB is browser-local storage, not encrypted storage. Signing out preserves
pending records scoped to the prior account; they are not made available to a
different account. The app does not store passwords, access tokens, or
Supabase secrets in IndexedDB.

## Authentication

- Signup stores the requested name and optional phone in Supabase Auth metadata;
  the migration's trusted database trigger creates the profile and default NPR
  settings when an Auth user is created.
- Login uses Supabase's persisted browser session. Protected routes wait for
  session restoration and return users to their original internal route after
  login.
- Forgot password sends a recovery link to `/reset-password`; that link must be
  allowed in the Supabase Auth URL configuration. Configure the local Vite
  origin and deployed callback URLs in Supabase Redirect URLs.
- `/demo` keeps sample screens separate. Account routes do not display or query
  those fixtures. The account dashboard shows people and financial summaries;
  transaction and payment records are linked to permanent person profiles.
- `/settings` displays the signed-in profile and provides local sign-out.

## Verification notes

`npm run build` type-checks and builds the frontend. With Supabase credentials
and a migrated project, manually test signup, verification, login, reset,
logout, and session restoration. Without a project, authentication and live
database/RLS behavior cannot be exercised; use two real test accounts to verify
tenant isolation before production. Lint status depends on the local Windows
environment and is not an authentication/database test.
