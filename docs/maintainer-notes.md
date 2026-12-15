# Maintainer notes: known quirks and gaps

These are things noticed while reading the code to write these docs (commit `203a258`).
None of them has been fixed. They are recorded here so the next person doesn't rediscover
them the hard way, and so a fix can be planned on purpose instead of by accident.

Each entry says **what** happens, **where** it lives, **why it matters**, and a **suggested fix**.
Line numbers are approximate; search for the function name if they have drifted.

| Tag | Meaning |
|---|---|
| 🐞 Bug | Users can see wrong data or wrong behaviour today. |
| ⚠️ Risk | Not visible today, but it bites under a plausible condition (bad config, scaling, API use). |
| ≠ Inconsistency | Two parts of the app answer the same question differently. |
| 🧹 Cleanup | Dead settings, stale comments, small papercuts. |

## Summary

| # | Tag | Area | One-liner |
|---|---|---|---|
| 1 | 🐞 | Events page | Editing an event shifts its time by the browser's UTC offset (−7 h in WIB). |
| 2 | ⚠️ | Corrective API | `POST`/`PATCH` can set a ticket straight to Resolved/Closed, skipping the Resolve/Close flow. |
| 3 | ⚠️ | Comments API | Any signed-in user can read and post comments on any record type, regardless of module permissions. |
| 4 | ⚠️ | Events service | Changing only the reminder lead time doesn't move `next_run_at`; changing only the time resets the lead time to 0. |
| 5 | ⚠️ | Scheduler | The re-entrancy guards are per process; two app processes would double-send reminders. |
| 6 | ⚠️ | Auth | `SESSION_SECRET` silently falls back to a hard-coded default. |
| 7 | ≠ | Service expiry | "Expiring" means 3 months (status), 30 days (dashboard, bell) or ≤45 days including already-expired (Reports). |
| 8 | ≠ | Passwords | Minimum length is 4 (login), 6 (admin set/reset), 8 (self-service, seed). |
| 9 | ≠ | Dates | A few date calculations use the server's local time instead of WIB/UTC helpers. |
| 10 | ≠ | Reports | `pocSuccessPct` divides by all POCs, including active ones. |
| 11 | ≠ | Reports | `alertsDispatched` is capped at 25 because it counts a `limit(25)` query. |
| 12 | 🐞 | Reports CSV | The header row is only written when the scope includes corrective. |
| 13 | 🧹 | Dashboard | `healthRatePct` falls back to a made-up 92 and isn't shown anywhere. |
| 14 | 🧹 | Settings | Three of four `ops_preferences` fields are stored but never used. |
| 15 | 🧹 | Docs/comments | README and code comments mention a "cron endpoint" that doesn't exist. |
| 16 | 🧹 | Events | Recurring events roll forward from "now", not from the planned slot. |
| 17 | 🧹 | Events | With no recipients, reminders go to the first two active users. |
| 18 | 🧹 | Lookups | Dropdowns list only active users, so a deactivated assignee shows as blank in edit forms. |

---

## Security and access

### 3. Comments API only checks sign-in ⚠️

- **Where:** `src/app/api/comments/route.ts`. Both `GET` and `POST` use `route(null, …)`.
- **What:** `route(null)` requires a session but no permission. Comments are keyed by
  `(entityType, entityId)`, where `entityType` is any of `COMMENT_ENTITY_TYPES`
  (corrective, preventive, implementation, poc, pipeline, customer). Any signed-in user, even one whose
  role can't open that module, can list or add comments on any of those records by calling the API
  directly. The UI only shows comment panels where the user can open the page; the API doesn't check.
- **Fix:** map each `entityType` to its module's read/write permission (e.g. `pipeline` →
  `pipeline:read` for `GET`, `pipeline:write` for `POST`) and check it with `hasPermission` in the
  handler.

### 6. `SESSION_SECRET` falls back to a public default ⚠️

- **Where:** `hashSessionToken()` in `src/lib/auth.ts`:
  `process.env.SESSION_SECRET ?? "virtusms-local-session-secret"`.
- **What:** if the variable is missing, sessions still work, using a secret that is in the source code.
  The practical risk is small because session tokens are 32 random bytes. The secret only matters if
  the `sessions` table leaks. But a missing variable should not go unnoticed.
- **Fix:** throw at startup when `NODE_ENV === "production"` and `SESSION_SECRET` is unset or equal to
  either known default (`.env.example` ships a different placeholder).

### 2. Corrective tickets can skip the Resolve / Close flow via the API ⚠️

- **Where:** `correctiveTicketSchema.status` (`src/shared/schemas.ts`, extended by
  `correctiveCreateSchema` and made partial by `correctiveUpdateSchema`) accepts all of
  `CORRECTIVE_STAGES`, and `updateCorrective()` (`src/server/services/corrective.ts`) applies any
  status change.
- **What:** the UI only offers the work stages (Reported, Diagnosing, In Repair) in the create/edit
  form, and moves to Resolved/Closed through `resolveCorrective()` / `closeCorrective()`. A direct
  `POST` or `PATCH` can instead:
  - create a ticket already Resolved or Closed;
  - jump from any work stage straight to **Closed**, bypassing the "close only from Resolved" rule;
  - jump to **Resolved** without the CM report PDF being attached or the customer being notified.

  `requireResolution()` still insists on a resolution detail, and `assertNotClosed()` still makes
  Closed final, so the damage is limited to records missing their report and activity trail.
- **Fix:** restrict `status` in the create/update schemas to the work stages and leave Resolved/Closed to
  the dedicated endpoints. Check that no import or script relies on the old behaviour first.

---

## Dates and time zones

### 1. Event form shifts the time on edit 🐞

- **Where:** `src/app/events/page.tsx`: `openCreate()` (≈ line 108), the `?ref=` prefill (≈ line 65),
  `openEdit()` (≈ line 134) and the submit (≈ line 160).
- **What:** a `<input type="datetime-local">` holds *local* wall-clock time. The page fills it with
  `new Date(x).toISOString().slice(0, 16)`, which is *UTC*, but on submit parses it back with
  `new Date(form.scheduledAt)`, which reads it as *local*. In WIB (UTC+7):
  - opening an event saved for 10:00 WIB shows **03:00**;
  - saving without touching the field stores **03:00 WIB**, so the event moves 7 hours earlier on
    every edit;
  - the "tomorrow" default for new events is 7 hours earlier than intended.
- **Fix:** format with local parts, e.g. a small helper
  `toLocalInput(d) = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)`,
  and use it in all three places. Submit can stay as is.

### 9. Some date math uses the server's local time ≠

- **Where:**
  - `nextVisitDate()` in `src/shared/pm.ts` (`getDate`/`setMonth`), used by `updatePreventive()` for
    "schedule next visit";
  - `computeNextRunDate()` in `src/lib/utils.ts` (`setDate`/`setMonth`), used for recurring events;
  - the dashboard's `weekStart` in `src/server/services/dashboard.ts` (`setHours(0,0,0,0)`, `getDay()`);
  - the year in record codes, `nextFormattedCode()` in `src/server/services/common.ts`
    (`new Date().getFullYear()`): on a UTC server, records created between 00:00 and 07:00 WIB on
    1 January still get last year's code.
- **What:** the rest of the app does date maths in UTC (`addMonthsUtc` in `serviceRules.ts`) or
  explicitly in WIB (`src/shared/deadline.ts`). These three follow the server's `TZ`. On a server set to
  UTC, "this week" on the dashboard starts at 07:00 WIB on Monday, and a visit dated near midnight
  can move by a day.
- **Fix:** either set `TZ=Asia/Jakarta` in the service's environment (simplest; add it to the variable
  table in [Operations](operations.md#environment-variables)) or rewrite these with UTC/WIB helpers.

---

## Scheduler and email

### 4. Event reminder time isn't recomputed consistently ⚠️

- **Where:** `updateEvent()` in `src/server/services/events.ts` (≈ line 76):
  `...(scheduledAt && { scheduledAt, nextRunAt: reminderTime(scheduledAt, d.reminderMinutesBefore ?? 0) })`.
- **What:**
  - a `PATCH` that changes `scheduledAt` but not `reminderMinutesBefore` sets `next_run_at` to the
    event time itself (lead time 0), although the stored lead time is still, say, 60;
  - a `PATCH` that changes only `reminderMinutesBefore` updates the column but leaves `next_run_at`
    where it was.

  The Events page always sends the whole form, so users rarely hit this; API clients and partial
  updates do.
- **Fix:** load the row first and compute
  `reminderTime(d.scheduledAt ?? before.scheduledAt, d.reminderMinutesBefore ?? before.reminderMinutesBefore)`
  whenever either field is present.

### 5. Scheduler guards are per process ⚠️

- **Where:** `processingDue` in `src/lib/mailer.ts` (`processDueEvents`) and `lastRun` in
  `src/server/services/monitoring.ts` (`runScheduledChecks`).
- **What:** both are module-level variables. With one Node process (today's deployment) they stop
  overlapping runs. With two (a second instance, PM2 cluster mode, a blue/green overlap during deploy)
  each process sends the same due reminder, because `processDueEvents` selects due events and only
  updates them *after* sending. SLA/PM/implementation/POC alerts are safe: they claim a flag column
  with `UPDATE … WHERE flag IS NULL` first (see [Scheduler and alerts](scheduler-and-alerts.md)).
- **Fix:** claim each event before sending, e.g.
  `UPDATE events SET next_run_at = <next> WHERE id = $1 AND next_run_at = <old> RETURNING *`, and only
  send when a row comes back. Or take a Postgres advisory lock for the whole loop.

### 16. Recurring events roll forward from "now" 🧹

- **Where:** `processDueEvents()` computes the next run from `max(next_run_at, now)`.
  `dispatchEventNow()` ("Send now") computes it from `now`.
- **What:** each run drifts by however late the scheduler was (up to ~60 s). After downtime there is
  no burst of catch-up mails, which is good. But **Send now** on a weekly 09:00 reminder used at
  15:20 moves all future runs to 15:20.
- **Fix:** if fixed slots matter, step from `next_run_at` by the recurrence until it is in the future,
  and make "Send now" leave `next_run_at` alone.

### 17. Fallback recipients 🧹

- **Where:** `processDueEvents()` in `src/lib/mailer.ts`: `activeUsers.slice(0, 2)`.
- **What:** an event with an empty recipient list is sent to the first two active users in query
  order, which is effectively arbitrary.
- **Fix:** make recipients required in `eventCreateSchema`, or fall back to users holding a specific
  permission (e.g. `events:write`).

---

## Numbers that disagree

### 7. Three definitions of "expiring" ≠

| Where | Rule |
|---|---|
| Service status (`serviceStatus()` / `expiringHorizon()` in `src/shared/serviceRules.ts`) | End date within **3 months** → *Expiring Soon* |
| Dashboard KPI "Expiring services" (`dashboard.ts`) | End date in **0–30 days** |
| Notification bell (`SERVICE_EXPIRY_DAYS = 30` in `notifications.ts`) | End date in **0–30 days** |
| Reports `expiringServices` (`reports.ts`) | `days <= 45`, **including services that already expired** (negative days) |

So a service can show *Expiring Soon* in the grid while the dashboard counts zero expiring services,
and the Reports number includes services that ended long ago. None of the three counts look at Recog: a
**Closed** (Recog) service still counts as in force on the Dashboard and in the expiring windows until its
End Date.
**Fix:** pick one window (probably `SERVICE_EXPIRING_MONTHS`) and have all four call the same helper;
exclude already-expired services from "expiring" counts, or label them separately.

### 8. Password length rules ≠

| Where | Minimum |
|---|---|
| `loginSchema.password` | 4 |
| `userCreateSchema.password`, `userUpdateSchema.password` (admin sets/resets) | 6 |
| `passwordChangeSchema.newPassword`, profile page, `db:seed` admin | 8 |

The login minimum is harmless (it only rejects obviously short input), but an admin can create a
6-character password that the user could never choose themselves.
**Fix:** one `PASSWORD_MIN = 8` constant used by the admin and self-service schemas.

### 10. POC success rate counts active POCs ≠

- **Where:** `pocSuccessPct` in `src/server/services/reports.ts` (≈ line 163).
- **What:** `successful / all POCs`. Every POC still in Scoping/Running lowers the rate, so the number
  drops whenever new POCs are opened.
- **Fix:** divide by decided POCs only (Approved + Dropped, or outcome set), and show "n/a" when none.

### 11. Alerts dispatched is capped at 25 ≠

- **Where:** `reports.ts`. `alertsDispatched: alertLogs.length` counts a query that has `.limit(25)`
  (the same rows feed the "recent alerts" list).
- **Fix:** a separate `count(*)` over `email_alert_logs`, optionally for the report period.

### 13. `healthRatePct` 🧹

- **Where:** `dashboard.ts` (≈ line 92).
- **What:** returned by the API, not shown on the Dashboard, and falls back to **92** when there is
  no data, which is a made-up figure.
- **Fix:** remove it, or return `null` for no data and show it somewhere.

---

## Reports CSV

### 12. Header row only with corrective scope 🐞

- **Where:** `buildReportCsv()` in `src/server/services/reports.ts`: the
  `SECTION,CODE,TITLE,…` line is pushed inside the `scope === "corrective" || scope === "all"` branch.
- **What:** `?format=csv&scope=preventive` or `scope=services` produces a CSV without a header row,
  so spreadsheets treat the first record as the header.
- **Fix:** push the header once, before the scope branches.

---

## Dead settings and stale text

### 14. Unused `ops_preferences` fields 🧹

`app_settings.ops_preferences` stores `companyName`, `defaultSlaWarningDays`,
`autoEscalateCriticalMinutes` and `currencySymbol`. Settings → SLA & Contract Alert Thresholds lets
admins edit the first three (`currencySymbol` has no input; it is just carried along). Only
`autoEscalateCriticalMinutes` is read (by the Critical auto-escalation check in `corrective.ts`). Email
text, SLA warnings and money formatting (`formatCurrency` in `src/lib/utils.ts`, fixed to IDR) don't
use the others.
**Fix:** either wire them in (company name into email signatures, warning days into an SLA "due soon"
alert) or remove them from the form so admins don't expect an effect.

### 15. "Cron endpoint" mentions 🧹

There is no cron route. Background work runs from the in-process loop started in
`src/instrumentation.ts` (and opportunistically when the Dashboard or Corrective list loads). Stale
mentions:

- `README.md` (≈ line 360): "…the cron endpoint, **Run Due Reminders**…";
- comment above the SLA monitoring block in `corrective.ts`;
- the doc comment on `runScheduledChecks` in `monitoring.ts`;
- the comment in `src/app/api/maintenance/corrective/route.ts`.

**Fix:** reword to "scheduler loop". If an external trigger is ever needed (e.g. serverless hosting),
add a `POST /api/scheduler/run` guarded by a shared secret.

### 18. Lookups list only active users 🧹

- **Where:** `src/server/services/lookups.ts` filters `users.isActive = true`.
- **What:** when an assignee or lead is deactivated, their records keep the ID, but the edit form's
  dropdown no longer has that option, so it shows blank or the placeholder. Check what each form
  sends in that case before relying on it.
- **Fix:** return inactive users too, flagged, and show them as "Name (inactive)" in a disabled option.

---

## Suggested order

1. **#1 Event time shift.** A real data-corrupting bug, a three-line fix.
2. **#12 CSV header.** One-line fix.
3. **#3 Comments permissions** and **#2 corrective status via API.** Small server-side checks.
4. **#4 / #5 Event scheduling.** Do them together. They touch the same code.
5. **#7 Expiry window.** Needs a product decision on the window, then a shared helper.
6. The rest as cleanup when the files are being touched anyway.

When fixing any of these, add a case to `tests/service-rules.test.ts` (pure rules) or the relevant
integration test (see [Operations → Testing](operations.md#testing)), and update this page: delete the entry,
don't just tick it.
