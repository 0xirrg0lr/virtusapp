# Architecture

## Stack

| Layer | Technology | Notes |
|---|---|---|
| Runtime | Node.js ≥ 20 (22 LTS recommended) | One always-on process (`next start`). |
| Web framework | Next.js 15 (App Router) + React 19 | Every page is a client component (`"use client"`). API = Route Handlers under `src/app/api`. |
| Language | TypeScript 5 (strict) | `pnpm typecheck` is the contract check between server and UI. |
| Styling | Tailwind CSS 3 | Inline utility classes, palette hard-coded (navy shell, `#FF2224` accent, `#1668AC` links). |
| Icons | `lucide-react` | |
| Database | PostgreSQL 16+ (production runs 18) | Accessed through `pg` connection pool. |
| ORM | Drizzle ORM 0.45 + drizzle-kit 0.31 | Schema in `src/db/schema.ts`; `drizzle-kit push` applies it (no migration files are kept). |
| Validation | zod 3 | Request schemas in `src/shared/schemas.ts`, shared by UI and API. |
| Email | nodemailer 6 | SMTP, or a "Sandbox Outbox" that only logs (see [Events & Email](features/events-and-email.md)). |
| PDF | In-house PDF 1.4 writer (`src/server/pdf/*`) | No browser, no external tool. |
| Tests | `node:test` via `tsx --test` | Pure-rule tests + an end-to-end API suite against a running server. |

There is no separate worker, queue or cron service: the background scheduler runs **inside** the Next.js
process (`src/instrumentation.ts`), which is why the app must run as one long-lived server.

## Folder layout

```
src/
├── app/                         Frontend pages (all "use client") + the API
│   ├── layout.tsx               Root: ToastProvider → ConfirmProvider → AuthProvider → page + SessionTimeout
│   ├── page.tsx                 Dashboard  (/)
│   ├── login/ corrective/ preventive/ implementations/ poc/ pipeline/ customers/
│   │   services/ products/ events/ reports/ team/ settings/ profile/ recycle-bin/
│   └── api/**/route.ts          Backend HTTP layer — thin: auth + validate + call a service
├── components/                  UI building blocks (never touch the DB)
│   ├── AppShell.tsx             Sidebar + top bar + notification bell
│   ├── AuthProvider.tsx         Session user, permissions, lookups, 401 watcher
│   ├── SessionTimeout.tsx       Idle sign-out + keep-alive
│   ├── grid/DataGrid.tsx        The service-desk grid used by every list
│   ├── RecordModal.tsx          A record's form as a full page (+ simple comments)
│   ├── maintenance/*            Corrective/Preventive record pages, ticket/visit panels, CM report editor
│   ├── dashboard/*              Charts, KPI strip, Targets panel
│   ├── products/targets.tsx     Target dialog + achievement bar
│   └── records/ActivityHistory  Timeline grid of a record
├── server/                      Backend only
│   ├── http.ts                  route() guard, parseBody(), ApiError, serialize(), definedFields()
│   ├── entities.ts              entity type → read/write permission map
│   ├── services/*.ts            Business logic + DB access, one file per module
│   └── pdf/*.ts                 PDF writer, fonts, images, layout, CM report renderer
├── shared/                      Imported by BOTH sides (no server imports allowed)
│   ├── constants.ts             Stages, enums, categories, thresholds, session options
│   ├── schemas.ts               zod request schemas
│   ├── types.ts                 API response types (Wire<T>)
│   ├── serviceRules.ts          Service status, Service Type mapping, price, visit spreading
│   ├── sla.ts / pm.ts / deadline.ts   Countdown/state helpers used by lists, bell and alerts
│   ├── cmReport.ts / richText.ts      CM report field model, completeness rules, rich text parser
├── db/                          schema.ts, index.ts (pool + drizzle), seed.ts, reset.ts
├── lib/                         auth.ts (sessions, hashing), rbac.ts (permissions + default roles),
│                                sessionPolicy.ts, mailer.ts, utils.ts
├── report/cm-report.html        Self-contained CM report editor (served into an iframe)
└── instrumentation.ts           Starts the 60 s scheduler when the Node server boots
tests/                           service-rules, cm-report (no server) and api-and-rbac (needs a server)
public/images/                   Logos (virtus-logo-full.png is embedded in CM reports)
logic/                           Original flowchart notes for Products/Targets/Recog (Mermaid)
```

## Request lifecycle

```mermaid
sequenceDiagram
  participant P as Page (browser)
  participant R as route() in src/server/http.ts
  participant A as lib/auth.ts
  participant S as server/services/<module>.ts
  participant DB as PostgreSQL

  P->>R: fetch("/api/...") with virtus_session cookie
  R->>A: requireApiAuth(permission)
  A->>DB: session by HMAC(token) — not expired, not idle
  A-->>R: user + permissions  (or 401 / 403 JSON)
  R->>R: parseBody(req, zodSchema)  (400 on invalid)
  R->>S: service(input, user.id)
  S->>DB: queries / transaction
  S->>S: logActivity / notifyByEmail (side effects)
  S-->>R: Wire<T> (serialize: Dates → ISO strings)
  R-->>P: 200/201 JSON, or { error, details } with ApiError status
```

1. **Pages** call the backend only with `fetch("/api/...")`. They import from `@/shared/*`,
   `@/components/*`, `@/lib/utils` and `@/lib/rbac` — never from `@/db`, `@/server` or `@/lib/auth`.
2. **`route(permission, handler)`** (`src/server/http.ts`) authenticates the session cookie, checks the
   permission, runs the handler and converts its return value to JSON. A handler may also return a raw
   `Response` (CSV, PDF, HTML).
3. **`parseBody(req, schema, message?)`** validates the JSON body with the shared zod schema and throws a
   400 `ApiError` with `details = error.flatten()` on failure.
4. **Services** hold all business rules. They throw `ApiError(status, message, details?)` — `badRequest()`
   (400), `notFound()` (404) or `new ApiError(409, …)` for conflicts — which `route()` turns into
   `{ "error": "...", "details": ... }` with that status. Any other error is re-thrown (500).
5. **`serialize()`** converts every `Date` to an ISO string so the result matches its `Wire<T>` type in
   `src/shared/types.ts`. Because response types are derived from the Drizzle row types, a schema change
   that the UI isn't ready for fails `pnpm typecheck`.

Routes whose permission depends on the request (activities, recycle bin, reports CSV) pass `null` to
`route()` and call `requirePermission(user, key)` themselves.

Public endpoints that do not use `route()`: `POST /api/auth/login`, `POST /api/auth/logout`,
`GET /api/auth/me`, `POST /api/auth/activity`, `GET /api/health`.

## Cross-cutting conventions

### IDs and codes
`nextSequence(table.id)` reserves the next value of the table's serial sequence with
`SELECT nextval(pg_get_serial_sequence(...))`; the row is inserted with that explicit id and its human code
is built from it (`nextFormattedCode("CM", id)` → `CM-2026-007`). Codes are therefore unique, safe under
concurrent creates and never reused after a delete.

### Money
All amounts are **Rupiah (IDR)**, whole numbers, stored in `bigint` columns read in `number` mode (exact up
to 9·10¹⁵). The UI shows them with `formatCurrency()` (`Rp 15.000.000`) and edits them with
`<MoneyInput>` (text box, thousand separators, no spinner). There is no exchange rate.

### Dates and time zones
- Timestamps are stored as `timestamp` (without zone) holding UTC.
- Contract dates (Start/End, targets, Recog Date) are calendar days saved as UTC midnight and displayed in UTC
  (`formatDate()`), so they never shift a day.
- Emails print times in WIB (`formatForEmail()` → `25 Nov 2026, 14:30 WIB`).
- Planned preventive visits are set to 09:00 WIB (02:00 UTC).

### Partial updates
PATCH endpoints accept `schema.partial()`; services copy only the keys that were sent with
`definedFields(input, [...keys])`, so an omitted field is never blanked.

### Side effects are best-effort
`notifyByEmail()` never throws: a failed email is recorded as `Delivery: Failed` in the record's Activity
History, but the business action still succeeds. Auto-assignment from a Service Number likewise turns
failures into `notes` returned to the user instead of failing the save.

### Idempotent alerts ("claim first")
Every scheduled alert has a timestamp column (`escalated_at`, `sla_breach_notified_at`,
`reminder_sent_at`, `overdue_notified_at`). A check first runs
`UPDATE … SET flag = now() WHERE id = ? AND flag IS NULL RETURNING id` and only sends when it won the row, so
two overlapping runs never double-send. Changing the date the alert is about (reschedule, new SLA target,
new go-live/review date, reopen) clears the flag and re-arms the alert.

### Soft delete
Every business **Delete** moves the row — and everything its delete would cascade to — into
`deleted_records` as JSON (see [Recycle Bin](features/recycle-bin-history-comments.md)). List and report
queries need no `deleted` filter: a binned record simply isn't in its table.

## Startup

`src/instrumentation.ts` → `register()` runs once per Node process (guarded by
`globalThis.__virtusSchedulerStarted`). It waits 8 s, then every 60 s runs:

1. `processDueEvents()` — send scheduled reminder emails (`src/lib/mailer.ts`)
2. `runScheduledChecks()` — SLA, PM, go-live, POC review checks and service status sync
   (`src/server/services/monitoring.ts`)

Errors in a tick are swallowed (so a database that isn't migrated yet doesn't crash the server). The last
tick time is exposed by `GET /api/health` as `schedulerLastBeat`. Details: [Scheduler & alerts](scheduler-and-alerts.md).

`src/db/index.ts` creates one `pg.Pool` per process (`PG_POOL_MAX`, default 15) and keeps it on
`globalThis` so dev hot-reload doesn't leak connections. `next.config.ts` marks `pg` and `nodemailer` as
`serverExternalPackages` so they never get bundled into client code.

## Adding a module

1. Table in `src/db/schema.ts` (add `created_at`/`updated_at`; decide `onDelete` for every FK — it drives
   the Recycle Bin).
2. Enums / stages in `src/shared/constants.ts`; permission keys in `PERMISSIONS` and the default roles in
   `src/lib/rbac.ts`.
3. Request schema in `src/shared/schemas.ts`.
4. Response type in `src/shared/types.ts` (derive from the row type with `Row<typeof db.table>`).
5. Service in `src/server/services/<module>.ts` (validate, write, `logActivity`, `notifyByEmail`,
   `moveToRecycleBin` for delete).
6. Register it in `BIN_MODULES` / `TABLES` in `recycleBin.ts` if it can be deleted, and in
   `ENTITY_PERMISSIONS` (`src/server/entities.ts`) if it has an Activity History.
7. Thin route in `src/app/api/<module>/route.ts` (+ `[id]/route.ts`).
8. Page in `src/app/<module>/page.tsx` using `AppShell`, `DataGrid`, `RecordModal`; add it to the sidebar in
   `AppShell.tsx`.
9. Extend `tests/api-and-rbac.test.ts` (the "All UI routes return HTTP 200" list and a CRUD test).
10. `pnpm db:push` on each environment (back up first — see [Operations](operations.md)).

## Splitting front and back end later

`src/app` (minus `api`) + `src/components` + `src/shared` form the frontend; `src/server` + `src/db` +
`src/lib` + `src/shared` + the route files form the backend. The frontend already speaks only HTTP, so the
split is a move of folders plus a base URL for `fetch`.
