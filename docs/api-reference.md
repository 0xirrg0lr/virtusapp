# API reference

All endpoints live under `/api` (`src/app/api/**/route.ts`) and speak JSON unless noted.

**Auth:** session cookie `virtus_session` (set by `POST /api/auth/login`). Without a valid session every
guarded endpoint returns `401 { "error": "Authentication required" }`; without the permission
`403 { "error": "Missing permission: <key>" }`.

**Errors:** `{ "error": string, "details"?: unknown }` with status 400 (validation / business rule), 404,
409 (conflict / duplicate / blocked delete), 413 (CM report too large). zod failures put
`error.flatten()` in `details`; CM report confirm puts `{ problems: [...] }` there.

**Conventions:** create → `201 { item }`; update → `200 { item }`; delete → `200 { ok: true }` (moves to
the Recycle Bin where the module supports it); list → `200 { items }`. Dates are ISO strings. Money is whole
Rupiah. Request schemas are in `src/shared/schemas.ts`; response types in `src/shared/types.ts`.

"Any" in the permission column = any signed-in user.

## Auth & session

| Method | Path | Permission | Body / query | Response |
|---|---|---|---|---|
| POST | `/api/auth/login` | public | `{ email, password }` | `{ user }` + `Set-Cookie`. 401 invalid credentials, 403 deactivated. |
| POST | `/api/auth/logout` | public | — | `{ ok }`, clears cookie and session row. |
| GET | `/api/auth/me` | public | — | `{ user, session: { idleTimeoutMinutes } }` or 401. |
| POST | `/api/auth/activity` | cookie | — | Keep-alive. `{ ok, idleTimeoutMinutes }` or 401 when expired. |
| GET | `/api/health` | public | — | `{ ok, database, schedulerActive, schedulerLastBeat, timestamp }`; 500 when the DB is down. |

## Profile

| Method | Path | Permission | Body | Notes |
|---|---|---|---|---|
| PATCH | `/api/profile` | any | `{ firstName?, lastName?, avatar? }` | → `{ ok, name, hasAvatar }` |
| POST | `/api/profile/password` | any | `{ currentPassword, newPassword (≥ 8) }` | Signs out the user's other sessions. |

## Lookups, notifications

| Method | Path | Permission | Response |
|---|---|---|---|
| GET | `/api/lookups` | any | `LookupsData`: customers, partners, products, services (with types), **active** users, roles, solutions + categories, teams, `badges { corrective, preventive, pipeline, events }`. |
| GET | `/api/notifications` | any (filtered by read permissions) | `{ items: NotificationItem[], counts: { critical, warning } }` |

## Dashboard & reports

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/dashboard` | `dashboard:read` | Runs scheduled checks (≤ 1/min). Returns `metrics`, `pipelineByStage`, `recognition`, `targets { all, items }`, `overview { all, implementations, poc, preventive, corrective }` (all items for `super_admin`, assigned PIC items only for other users), `incidentsByCustomer`, `upcomingWorkload` (12 weeks), `recentCorrective`, `upcomingPm`, `upcomingEvents`, `recentAlerts`. |
| GET | `/api/reports` | `reports:read` | JSON summary (see [Reports](features/dashboard-reports-notifications.md#reports-reports)). |
| GET | `/api/reports?format=csv&scope=all\|corrective\|preventive\|services\|pipeline` | `reports:read` **and** `reports:export` | `text/csv` attachment. |
| POST | `/api/reports` | `reports:export` | `{ recipients: email[], subject? }` → `{ dispatch }` (email digest). |

## Service Numbers

| Method | Path | Permission | Body | Response |
|---|---|---|---|---|
| GET | `/api/services` | `services:read` | — | `{ items: ServiceItem[] }` (status computed live). |
| GET | `/api/services/:id/linked` | `services:read` | — | `ServiceLinkedRecords` (`implementations[]`, `corrective { record, tickets[] }`, `preventive { record, visits[] }`). |
| POST | `/api/services` | `services:write` | `serviceCreateSchema` | `201 ServiceSaveResponse { item, assigned, notes }` (auto-generates `SRV-YYYY-NNNN` when `serviceNumber` is omitted). |
| PATCH | `/api/services/:id` | `services:write` | partial | `ServiceSaveResponse` (`serviceNumber` is immutable). |
| DELETE | `/api/services/:id` | `services:delete` | — | Recycle Bin (with records, tickets, visits, reports). |

`serviceCreateSchema`: `serviceNumber?`, `pid?`, `title`, `serviceTypes[] (≥1 of Installation/Preventive/Corrective)`,
`slaTier`, `cmOption`, `installPriceIdr`, `pmPriceIdr`, `pmCount (0–60)`, `cmPriceIdr`, `cmCount (0–60)`,
`startDate`, `endDate`, `customerId`, `partnerId?`, `productId?`, `solutionId?`, `licenseType?`, `licenseQty`,
`recogStatus`, `recogDate?`, `notes?`. Status and total price are **not** inputs.

## Corrective maintenance

| Method | Path | Permission | Body | Notes |
|---|---|---|---|---|
| GET | `/api/maintenance/corrective/records` | `maintenance:read` | — | `{ items: CorrectiveRecordItem[] }`; runs checks. |
| GET | `/api/maintenance/corrective/records/:id` | `maintenance:read` | — | `CorrectiveRecordDetail { record, slots[] }` (tickets include `report` meta). |
| POST | `/api/maintenance/corrective/records/:id/bast` | `maintenance:write` | — | `{ record }`: Status OnGoing → BAST (today), once; 400 when already BAST or PO/Closed. |
| GET | `/api/maintenance/corrective` | `maintenance:read` | — | `{ items: CorrectiveItem[] }` (all tickets); runs checks. |
| POST | `/api/maintenance/corrective` | `maintenance:write` | `correctiveCreateSchema` (`recordId`, `sequence`, `ticketsUsed`, `ticketsReason` + ticket fields) | Log a ticket on a tab. 409 when tabs are taken. |
| PATCH | `/api/maintenance/corrective/:id` | `maintenance:write` | `correctiveUpdateSchema` (partial ticket fields) | Refused when Closed or locked. |
| DELETE | `/api/maintenance/corrective/:id` | `maintenance:delete` | — | Last ticket of a record only; not Closed. |
| POST | `/api/maintenance/corrective/:id/tickets` | `maintenance:write` | `{ ticketsUsed (1–60), ticketsReason (≥5) }` | Update Ticket. |
| POST | `/api/maintenance/corrective/:id/resolve` | `maintenance:write` | `{ resolutionDetail (≥5), notifyCustomer }` | |
| POST | `/api/maintenance/corrective/:id/close` | `maintenance:write` | `{ note? }` | From Resolved only. |
| POST | `/api/maintenance/corrective/:id/reopen` | `maintenance:write` | `{ reason (≥5) }` | From Resolved only. |
| GET | `/api/maintenance/corrective/:id/report` | `maintenance:read` | — | `CmReportResponse { ticket, editable, locked, data, meta, prefill }` |
| PUT | `/api/maintenance/corrective/:id/report` | `maintenance:write` | `{ data: CmReportData }` | Save draft → `{ meta }`. |
| POST | `/api/maintenance/corrective/:id/report/confirm` | `maintenance:write` | `{ data, notifyCustomer }` | → `{ item, meta, pages, resolved }`; 400 with `details.problems` when incomplete. |
| GET | `/api/maintenance/corrective/:id/report/pdf` | `maintenance:read` | — | `application/pdf` attachment; 404 before the first Confirm. |
| GET | `/api/maintenance/corrective/report-template` | `maintenance:read` | — | The editor HTML (`X-Frame-Options: SAMEORIGIN`). |

Ticket fields (`correctiveTicketSchema`): `title (2–180)`, `description`, `severity`, `status`, `rootCause?`,
`resolutionDetail?`, `category`, `subcategory`, `source`, `dueDate?`, `partnerId?`, `assigneeId?`.

## Preventive maintenance

| Method | Path | Permission | Body | Notes |
|---|---|---|---|---|
| GET | `/api/maintenance/preventive/records` | `maintenance:read` | — | `{ items: PreventiveRecordItem[] }`; runs checks. |
| GET | `/api/maintenance/preventive/records/:id` | `maintenance:read` | — | `PreventiveRecordDetail { record, slots[] }` |
| POST | `/api/maintenance/preventive/records/:id/bast` | `maintenance:write` | — | `{ record }`: as for Corrective. |
| GET | `/api/maintenance/preventive` | `maintenance:read` | — | `{ items: PreventiveItem[] }`; runs checks. There is no POST: visits come from the PM amount. |
| PATCH | `/api/maintenance/preventive/:id` | `maintenance:write` | `preventiveUpdateSchema` | Refused when locked; status Completed refused. |
| DELETE | `/api/maintenance/preventive/:id` | `maintenance:delete` | — | Only stand-alone (legacy) visits; record visits → 400. |
| POST | `/api/maintenance/preventive/:id/complete` | `maintenance:write` | `{ completionNotes (≥5), scheduleNext, nextScheduledDate?, notifyCustomer }` | → `{ item, next }` |

## Implementations & POC

| Method | Path | Permission | Body | Notes |
|---|---|---|---|---|
| GET | `/api/implementations` | `delivery:read` | — | runs checks |
| POST | `/api/implementations` | `delivery:write` | `implementationCreateSchema` | status Go-Live refused |
| PATCH | `/api/implementations/:id` | `delivery:write` | partial | |
| DELETE | `/api/implementations/:id` | `delivery:delete` | — | Recycle Bin |
| POST | `/api/implementations/:id/go-live` | `delivery:write` | `{ handoverNotes (≥5), notifyCustomer }` | |
| GET | `/api/poc` | `delivery:read` | — | runs checks |
| POST | `/api/poc` | `delivery:write` | `pocCreateSchema` | Approved / non-Pending outcome refused |
| PATCH | `/api/poc/:id` | `delivery:write` | partial | refused once decided |
| DELETE | `/api/poc/:id` | `delivery:delete` | — | Recycle Bin |
| POST | `/api/poc/:id/decide` | `delivery:write` | `{ outcome: Success\|Extended\|Dropped, evaluationScore, decisionNotes (≥5), newReviewDate? (required for Extended), notifyCustomer, createDeal, dealValueIdr }` | → `{ item, deal }` |

## Pipeline

| Method | Path | Permission | Body |
|---|---|---|---|
| GET | `/api/pipeline` | `pipeline:read` | — |
| POST | `/api/pipeline` | `pipeline:write` | `pipelineCreateSchema` |
| PATCH | `/api/pipeline/:id` | `pipeline:write` | partial |
| DELETE | `/api/pipeline/:id` | `pipeline:delete` | — |

## Customers & partners

| Method | Path | Permission | Body |
|---|---|---|---|
| GET / POST | `/api/customers` | `customers:read` / `customers:write` | `customerCreateSchema`. 409 when another customer has the name (case / spaces ignored). Returns `contacts` and (with `services:read`) `licenses` (full service purchase history for the History tab). |
| PATCH / DELETE | `/api/customers/:id` | `customers:write` / `customers:delete` | partial (`logo` can be replaced, not removed); 409 on a taken name |
| GET | `/api/customers/:id/logo` | `customers:read` | — | The logo picture (`image/png` / `image/jpeg`); 404 when it has none. The list returns `hasLogo` instead of the logo. |
| POST | `/api/customers/:id/contacts` | `customers:write` | `customerContactSchema` → `201 { item: CustomerItem }` (syncs primary contact) |
| PATCH / DELETE | `/api/customers/:id/contacts/:contactId` | `customers:write` | partial / — → `{ item: CustomerItem }` |
| GET / POST | `/api/partners` | `customers:read` / `customers:write` | `partnerCreateSchema`; returns `contacts`; 409 when another partner has the name |
| PATCH / DELETE | `/api/partners/:id` | `customers:write` / `customers:delete` | partial; 409 on a taken name |
| POST | `/api/partners/:id/contacts` | `customers:write` | `partnerContactSchema` → `201 { item: PartnerItem }` (syncs primary contact) |
| PATCH / DELETE | `/api/partners/:id/contacts/:contactId` | `customers:write` | partial / — → `{ item: PartnerItem }` |

## Products, solutions, targets

| Method | Path | Permission | Body |
|---|---|---|---|
| GET / POST | `/api/products` | `products:read` / `products:write` | `{ name, description, status, logo? }` (`name` unique, 409 on clash) |
| PATCH / DELETE | `/api/products/:id` | `products:write` / `products:delete` | partial (`logo: null` clears it) |
| GET | `/api/products/:id/logo` | `products:read` | — | Product logo (`image/png` / `image/jpeg`); 404 when none. |
| GET / POST | `/api/solutions` | `products:read` / `products:write` | `{ productId?, name, description, status }` |
| PATCH / DELETE | `/api/solutions/:id` | `products:write` / `products:delete` | partial |
| POST | `/api/solutions/:id/categories` | `products:write` | `{ name }` → `201 { item: SolutionItem }` |
| PATCH / DELETE | `/api/solutions/:id/categories/:categoryId` | `products:write` | `{ name }` / — → `{ item: SolutionItem }` |
| GET / POST | `/api/product-targets` | `products:read` / `products:write` | `productTargetSchema` (includes `recognizedProductsIdr`) |
| PUT / DELETE | `/api/product-targets/:id` | `products:write` | full `productTargetSchema` (PUT, not PATCH) |

## Events, email, settings

| Method | Path | Permission | Body | Notes |
|---|---|---|---|---|
| GET | `/api/events` | `events:read` | — | `{ items, logs }` (logs = latest 50 email log rows) |
| POST | `/api/events` | `events:write` | `eventCreateSchema` | |
| PATCH | `/api/events/:id` | `events:write` | partial | |
| DELETE | `/api/events/:id` | `events:delete` | — | Recycle Bin |
| POST | `/api/events/process` | `events:dispatch` | `{ eventId? }` | With id: Send Now → `{ dispatched }`. Without: run due reminders + all scheduled checks. |
| GET | `/api/settings` | `settings:manage` | — | `{ smtp (masked), ops, session }` |
| PUT | `/api/settings` | `settings:manage` | `{ smtp?, ops?, session? }` | |
| POST | `/api/settings` | `events:dispatch` | `{ recipient? }` | Test email → `{ dispatch }` |

## Users, roles, job titles, teams

| Method | Path | Permission | Body / notes |
|---|---|---|---|
| GET | `/api/users` | `users:read` | Members with role, team, `productIds`, `hasAvatar`. |
| POST | `/api/users` | `users:manage` | `userCreateSchema` (password ≥ 6, `jobTitle` syncs `department`, optional `avatar`, `productIds?`). 409 on email. |
| PATCH | `/api/users/:id` | `users:manage` | `userUpdateSchema` (incl. `password?`, `avatar?`, `productIds?` replaces the list). |
| GET | `/api/users/:id/avatar` | any | User profile picture (`image/png` / `image/jpeg`); 404 when none. |
| DELETE | `/api/users/:id` | `users:manage` | Not self; not the last active Super Admin. Hard delete. |
| GET / POST | `/api/job-titles` | `users:read` / `users:manage` | `{ name, hierarchyTier }` (`BOD`\|`GM`\|`AGM`\|`Manager`\|`Leader`\|`Member`). |
| PATCH / DELETE | `/api/job-titles/:id` | `users:manage` | Renaming syncs users' `job_title` and `department`; 409 if still in use on delete. |
| GET | `/api/roles` | `users:read` | `{ items (with memberCount), availablePermissions }` |
| POST | `/api/roles` | `rbac:manage` | `{ name, description, permissions[] }` |
| PATCH / DELETE | `/api/roles/:id` | `rbac:manage` | System roles: no rename, no delete; Super Admin floor permissions kept. |
| GET | `/api/teams` | `users:read` | Teams with hierarchy slots (`bod`, `gm`, `agm`, `manager`, `leader`) and `members`. |
| POST | `/api/teams` | `users:manage` | `{ name, description, bodUserId?, gmUserId?, agmUserId?, managerUserId?, leaderUserId?, memberIds? }` |
| PATCH / DELETE | `/api/teams/:id` | `users:manage` | Syncs `users.team_id` when `memberIds` is sent; deleting leaves members without a team. |

## Activity History, comments, Recycle Bin

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/activities?entityType=&entityId=` | module **read** | `{ items: ActivityItem[] }` newest first. |
| POST | `/api/activities` | module **write** | `{ entityType, entityId, subject, body }` → note. |
| DELETE | `/api/activities/:id` | module **write** + author or `rbac:manage` | Notes only. |
| GET | `/api/comments?entityType=&entityId=` | any | `{ comments }` |
| POST | `/api/comments` | any | `{ entityType, entityId, body }` → `201 { comment }` |
| PATCH / DELETE | `/api/comments/:id` | author only | `{ body }` |
| GET | `/api/recycle-bin` | any (filtered to modules with `*:delete`) | `{ items, retentionDays }` |
| POST | `/api/recycle-bin/:id/restore` | that module's delete permission | → `{ notes }` |
| DELETE | `/api/recycle-bin/:id` | that module's delete permission | Purge permanently. |

Entity types for activities: `corrective`, `preventive`, `implementation`, `poc`, `pipeline`, `customer`.
