# Code reference

Function-by-function guide to the backend, shared and library code. Paths are relative to the repo root.
For behaviour and rules see the [feature pages](README.md#features-what-the-app-does-and-why); this page
answers "which function does that, and what else does it touch?".

Legend: **DB** = reads/writes tables · **Act** = writes Activity History · **Mail** = sends email.

## `src/server/http.ts` — HTTP plumbing

| Export | Purpose |
|---|---|
| `class ApiError(status, message, details?)` | Error type services throw; `route()` returns it as `{ error, details }` with `status`. |
| `badRequest(msg, details?)`, `notFound(msg?)` | 400 / 404 shortcuts. |
| `route(permission \| null, handler)` | Wraps a route handler: auth via `requireApiAuth`, permission check, runs `handler({ req, user, params })`, JSON-encodes plain results, passes `Response`s through, maps `ApiError`. |
| `parseBody(req, schema, message?)` | Parse + zod-validate the JSON body; 400 with `flatten()` details. |
| `idParam(params)` | Positive integer `:id` or 400 "Invalid ID". |
| `created(body)` | `201` JSON response. |
| `serialize(value)` | Deep-convert `Date` → ISO string; result typed as `Wire<T>`. |
| `definedFields(source, keys)` | Copy only keys whose value is not `undefined` (partial updates). |
| `requirePermission(user, key)` | Throw 403 when missing (for request-dependent checks). |

## `src/server/entities.ts`

| Export | Purpose |
|---|---|
| `ENTITY_TYPES`, `EntityType` | `corrective`, `preventive`, `implementation`, `poc`, `pipeline`, `customer`. |
| `ENTITY_PERMISSIONS` | entity → `{ read, write, section }` permission keys. |
| `parseEntityRef(type, id)` | Validate an `(entityType, entityId)` pair or 400. |
| `recordCode(type, id)` | Human code of a record (404 if missing). |

## `src/server/services/`

### `common.ts`
| Function | Purpose |
|---|---|
| `nextSequence(table.id)` | Reserve the next serial id (`nextval(pg_get_serial_sequence(...))`). |
| `nextFormattedCode(prefix, seq)` | `PREFIX-<year>-<seq padded to 3>`. |
| `parseDateOrNull(str)` | `Date` or null for empty/invalid. |
| `getCommentCounts(entityType)` | `Map<entityId, count>` of comments. |
| `userContact(id)` | `{ email, name }` or null. |
| `managerEmails()` | Emails of active Super Admins + Service Managers (by role slug). |
| `checkServiceBelongsToCustomer(serviceId, customerId)` | 400 if the service is missing or another customer's. |
| `checkCategory(categories, category, sub)` | 400 unless the subcategory belongs to the category. |
| `customerContact(customerId)` | `{ name, contactName, email }` when the customer has an email. |
| `removeRecordArtifacts(type, id)` | Delete a record's Activity History (used on purge). |

### `activities.ts`
| Function | Purpose |
|---|---|
| `logActivity({ entityType, entityId, type, category, subject, body?, actorId? })` | **DB** insert into `activities` (subject cut to 300). |
| `notifyByEmail({ entityType, entityId, to, subject, body, actorId?, attachments? })` | **Mail** via `sendAlertEmail`, then **Act** `Email / Outgoing Email` with delivery status. Never throws; no-op with no recipients. |
| `listActivities(type, id)` | Timeline newest first with actor names. |
| `addNote(type, id, subject, body, actor)` | **Act** a `Note`. |
| `deleteActivity(id, actor)` | Notes only; author or `rbac:manage`. |
| `getActivity(id)` | Row or 404. |

### `auth.ts`
`signIn(email, password)` → `{ session, user }`; 401 / 403 `ApiError`s. Uses `verifyPassword`, `createSession`.

### `serviceNumbers.ts`
| Function | Purpose |
|---|---|
| `listServiceNumbers()` | All services joined with customer, partner, product, solution, category, PIC; presented with `presentService`. |
| `createServiceNumber(input, actorId)` | Normalise number, validate dates/period/uniqueness/price/recog/solution, insert with computed status and total, then `assignToMenus` for all types. → `ServiceSaveResponse`. |
| `updateServiceNumber(id, input, actorId)` | Merge with the stored row, validate, `checkAmountsAgainstRecords`, save, `assignToMenus` for **newly ticked** types, `syncPreventiveVisits` when the PM amount changed. |
| `deleteServiceNumber(id, actorId)` | `moveToRecycleBin("service")`. |
| `syncServiceStatuses(now?)` | Scheduler: bulk-update `status` to match `end_date`; returns rows changed. |
| internal: `priceBreakdown`, `recognition`, `checkSolution`, `ensureNumberFree`, `duplicateNumber`, `contractDate`, `checkPeriod` | Validation helpers. |

### `serviceAssignments.ts`
`assignToMenus(service, addedTypes, actorId)` → `{ assigned, notes }`. Installation → `createImplementation`;
Preventive → `ensureRecord` + `planVisits`; Corrective → `ensureRecord`. Skips expired contracts and existing
records; never throws.

### `serviceView.ts`
`presentService(row)`: normalised `serviceTypes`, live `status`, breakdown numbers defaulted to 0.

### `maintenanceRecords.ts`
| Function | Purpose |
|---|---|
| `listCorrectiveRecords()` / `listPreventiveRecords()` | Records with service info + `used`, `done`, `current` (and `quota`; Unlimited → used + 1). |
| `getCorrectiveRecord(id)` / `getPreventiveRecord(id)` | `{ record, slots }`; corrective tickets carry CM report meta. |
| `ensureRecord(kind, service)` | Get or create the `CMR`/`PMR` record → `{ record, created }` (PO/Closed from the start when the service is Recog). |
| `markBast(kind, id)` | General Info's **BAST** button: OnGoing → BAST, `status_date` = `bast_at` = now; 400 unless OnGoing. |
| `syncRecordStatuses(serviceId, recogStatus)` | Recog → the service's records PO/Closed; Not Recog → back to BAST (if `bast_at`) or OnGoing. Called by `updateServiceNumber` when Recog changes. |
| `checkAmountsAgainstRecords(serviceId, types, pmCount, cmCount, unlimited?)` | 400 if the new CM/PM amount is below what is already used. |
| internal: `recordBases`, `slots`, `progress`, `withQuota`, `spanOf`, `lastTabOf` | Tab model: a ticket spans `ticketsUsed` tabs; tab k locked unless tab k-1's item is done or the same item. |

### `corrective.ts`
| Function | Purpose |
|---|---|
| `listCorrective(where?)` | Tickets with customer, partner, product, service code, engineer, comment count. |
| `getTicket(id)` | Raw row or 404. |
| `tabLabel(sequence, ticketsUsed)` | `CM 3` / `CM 3–4`. |
| `assertNotClosed(ticket, what?)` | 400 on Closed tickets. |
| `assertUnlocked(recordId, sequence)` | 400 unless the ticket covering tab `sequence−1` is done. |
| `createCorrective(input, actorId)` | Log a ticket on a tab (**DB**, **Act** `Ticket Logged`, **Mail** engineer). |
| `updateCorrective(id, input, actorId)` | Edit; `recordChanges` (**Act**, **Mail** on priority/assignee change). |
| `updateTicketsUsed(id, input, actorId)` | Update Ticket (**Act** `Tickets Used`). |
| `deleteCorrective(id, actorId)` | Last ticket only, not Closed → Recycle Bin. |
| `resolveCorrective(id, input, actorId, report?)` | → Resolved (**Act**, **Mail** engineer, optional customer with PDF). |
| `closeCorrective(id, input, actorId)` | Resolved → Closed (**Act**). |
| `reopenCorrective(id, input, actorId)` | Resolved → Diagnosing, fresh SLA, flags cleared (**Act**, **Mail**). |
| `runSlaChecks()` | Scheduler: Critical escalation + SLA breach (claim, **Act**, **Mail**). |
| internal: `checkTabsFree`, `ticketCovering`, `correctiveRecord`, `requireResolution`, `recordChanges` | |

### `cmReports.ts`
| Function | Purpose |
|---|---|
| `reportMetas(ticketIds)` | `Map<ticketId, CmReportMeta>` (no data/PDF bytes). |
| `virtusLogo()` | `public/images/virtus-logo-full.png` as a cached data URL. |
| `buildPrefill(ctx, now?)` | Initial report values from the ticket. |
| `getCmReport(ticketId, user)` | `{ ticket, editable, locked, data, meta, prefill }`. |
| `saveCmReportDraft(ticketId, data)` | Upsert draft (size ≤ 40 M chars). |
| `confirmCmReport(ticketId, { data, notifyCustomer }, actor)` | Validate completeness, render PDF, store, **Act** `CM Report`, resolve ticket (or email updated report). |
| `getCmReportPdf(ticketId)` | `{ fileName, bytes }` or 404. |
| `cmReportTemplate()` | Reads `src/report/cm-report.html` (cached in production). |

### `preventive.ts`
| Function | Purpose |
|---|---|
| `isCurrentVisit` | SQL fragment: no earlier visit of the same record is still open. |
| `listPreventive(where?)` | Visits with customer, product, service, engineer, comment count. |
| `planVisits(record, service, dates, firstSequence, total, actorId)` | Insert visits (**Act** each, **Mail** engineer once). |
| `syncPreventiveVisits(service, actorId)` | Match the PM amount: add visits or bin untouched trailing ones. |
| `updatePreventive(id, input, actorId)` | Edit (locked check, Completed refused, reschedule re-arms alerts; **Act**/**Mail** via `recordChanges`). |
| `deletePreventive(id, actorId)` | Only stand-alone visits → Recycle Bin. |
| `completePreventive(id, input, actorId)` | Complete (**Act**, optional customer **Mail**); optional next visit for stand-alone visits. |
| `runPmChecks()` | Scheduler: 24 h reminder + overdue alert for current visits. |
| internal: `assertUnlocked`, `insertPlan`, `frequencyLabel`, `getPlan` | |

### `implementations.ts`
`listImplementations`, `createImplementation` (**Act**, **Mail** lead, blocker alert), `updateImplementation`
(`recordChanges`: phase, target, milestones, blocker, lead), `deleteImplementation`, `goLiveImplementation`
(**Act**, **Mail** lead+managers, optional customer), `runImplChecks` (scheduler). Internal `announceBlocker`.

### `poc.ts`
`listPocs`, `createPoc` (**Act**, **Mail** lead), `updatePoc` (stage/outcome locked once decided; **Act** stage,
score, review date, lead; **Mail** new lead; new review date re-arms alerts),
`deletePoc`, `decidePoc` (**Act**, **Mail**, optional pipeline deal), `runPocChecks` (scheduler). Internal
`guardDecisionFields`.

### `pipeline.ts`
`listPipeline`, `createDeal`, `updateDeal` (Deal Closed → 100 %), `deleteDeal`. No activity or email.

### `customers.ts`
`listCustomers` (+ service count, contacts, `hasLogo`, full service history `licenses`), `getCustomer`, `createCustomer`
(logo required), `updateCustomer`, `customerLogo(id)`, `deleteCustomer`, `addCustomerContact` / `updateCustomerContact` /
`deleteCustomerContact` (syncs primary contact back to `customers`), `listPartners` (+ `contacts`), `getPartner`, `createPartner`,
`updatePartner`, `deletePartner`, `addPartnerContact` / `updatePartnerContact` / `deletePartnerContact`.

### `products.ts`, `solutions.ts`, `productTargets.ts`, `teams.ts`, `jobTitles.ts`
- `listProducts` (+ `hasLogo`, `serviceCount`, `targetCount`, `assignedUsers`), `createProduct`, `updateProduct`, `productLogo`, `deleteProduct`.
- `listSolutions` (+ `productName`, `categories`, `serviceCount`), `getSolution`, `createSolution`, `updateSolution`,
  `deleteSolution`, `addCategory`, `renameCategory`, `deleteCategory`.
- `listTargets(productIds?)` (`recognizedProductsIdr` + `serviceProductsIdr` = `achievedProductsIdr`, plus `userIds`), `createTarget`, `updateTarget`, `deleteTarget`, `productsOfUser(userId)`.
- `listTeams` (+ hierarchy slots `bod`, `gm`, `agm`, `manager`, `leader` and `members`), `createTeam`, `updateTeam` (syncs `users.team_id` when `memberIds` provided), `deleteTeam`.
- `ensureDefaultJobTitles`, `listJobTitles`, `createJobTitle`, `updateJobTitle` (renames sync users' `job_title` and `department`), `deleteJobTitle`.

### `users.ts`, `roles.ts`
- `listTeam` (+ `hasAvatar`), `createUser` (syncs `department = jobTitle`), `updateUser`, `userAvatar`, `deleteUser` (self / last Super Admin guards), `updateOwnProfile` (name + avatar), `changeOwnPassword` (signs out other sessions).
- `listRoles`, `createRole`, `updateRole` (`SUPER_ADMIN_FLOOR`), `deleteRole`.

### `settings.ts`
`getOpsPreferences()` (merged over defaults), `getSettings()` (SMTP password masked), `updateSettings(input)`
(keeps the stored SMTP password when the mask is sent; clears the session-policy cache),
`sendTestAlert(actor, recipient?)`.

### `events.ts`
`listEventsWithLogs()`, `createEvent`, `updateEvent`, `deleteEvent`, `dispatchEventNow(id)`; re-exports
`processDueEvents`.

### `dashboard.ts`, `reports.ts`, `notifications.ts`, `lookups.ts`
`getDashboard(user)`; `getReportSummary()`, `buildReportCsv(scope)`, `emailReportDigest(input, actor)`;
`getNotifications(user)`; `getLookups()`.

### `recycleBin.ts`
`BIN_MODULES`, `moveToRecycleBin(module, id, actorId)`, `restoreFromRecycleBin(user, entryId)`,
`purgeFromRecycleBin(user, entryId)`, `purgeExpired()`, `listRecycleBin(user)`. Internals: `capture`
(recursive cascade capture via `pg_constraint`), `referencingKeys`, `outgoingKeys`, `purgeEntry`.

### `monitoring.ts`
`runScheduledChecks({ minIntervalMs? })` runs the five checks in parallel; `runScheduledChecksQuietly()` =
rate-limited (60 s) and never throws.

## `src/lib/`

| File | Exports |
|---|---|
| `auth.ts` | `SESSION_COOKIE_NAME`, `sessionCookieSecure()`, `AuthenticatedUser`, `hashPassword`, `verifyPassword`, `hashSessionToken`, `createSession`, `destroySessionByRawToken`, `touchSession`, `getUserFromRawToken`, `getCurrentUser`, `requireApiAuth`. Server only. |
| `rbac.ts` | `PERMISSIONS`, `PermissionKey`, `ALL_PERMISSION_KEYS`, `DEFAULT_ROLE_DEFINITIONS`, `hasPermission`. Safe for the browser. |
| `sessionPolicy.ts` | `SESSION_POLICY_KEY`, `getSessionTimeoutMinutes()` (30 s cache), `clearSessionPolicyCache()`. |
| `mailer.ts` | `SmtpConfig`, `getSmtpConfig()`, `MailAttachment`, `sendAlertEmail()`, `processDueEvents()`. Server only. |
| `utils.ts` | `cn`, `formatShortDate`, `formatDate` (UTC calendar date), `toLocalInput`, `formatDateTime`, `formatForEmail` (WIB), `formatCurrency` (`Rp 1.234`), `formatCurrencyCompact`, `getInitials`, `escapeCsvCell`, `computeNextRunDate`. Browser-safe. |

## `src/shared/`

| File | Exports |
|---|---|
| `constants.ts` | Stage lists, `isCorrectiveDone`, `SLA_HOURS_BY_SEVERITY`, `CM_SOURCES`, `CM_CATEGORIES`, `SEVERITIES`, `PREVENTIVE_STAGES`, `PM_FREQUENCIES`, `PM_CATEGORIES`, `PM_CHECKLIST_TEMPLATES`, `PM_DEFAULT_CHECKLIST`, `PM_FREQUENCY_MONTHS`, `PM_DUE_SOON_DAYS`, `IMPLEMENTATION_*`, `IMPL_DUE_SOON_DAYS`, `POC_*`, `isPocFinished`, `PIPELINE_STAGES`, customer/partner enums, `SLA_TIERS`, `CM_OPTIONS`, `isUnlimitedCm`, `SERVICE_STATUSES`, `SERVICE_EXPIRING_MONTHS`, `SERVICE_TYPES`, `MAINTENANCE_TYPES`, `MAINTENANCE_KINDS`, `MAINTENANCE_RECORD_PREFIX`, `MAINTENANCE_MAX_SLOTS`, product/solution/recog statuses, event enums, `AVAILABILITIES`, `SESSION_TIMEOUT_OPTIONS`, `DEFAULT_SESSION_TIMEOUT_MINUTES`, `sessionTimeoutLabel`, `COMMENT_ENTITY_TYPES`, `PREVIEWABLE_MIME`, `RECYCLE_BIN_DAYS`. |
| `schemas.ts` | All zod request schemas (see [API reference](api-reference.md)) and `*Input` types. |
| `types.ts` | `Wire<T>`, every `*Item` / `*Response` type returned by the API. |
| `serviceRules.ts` | `addMonthsUtc`, `expiringHorizon`, `serviceStatus` (by End Date), `serviceStatusOf` (Closed when Recog, else by End Date), `normalizeServiceTypes`, `ServiceTypeChoice`, `choiceFromTypes`, `typesFromChoice`, `typeChoiceProblem`, `serviceTypeSummary`, `servicePrice` (license / install / pm / cm / maintenance, products = License, services = Installation + Maintenance, total), `spreadVisitDates`. |
| `sla.ts` | `SlaState`, `defaultSlaDue`, `formatDuration` (`45m`, `3h 20m`, `2d 4h`), `slaInfo`. |
| `pm.ts` | `nextVisitDate`, `pmScheduleInfo`, `currentVisitIds`. |
| `deadline.ts` | `deadlineInfo({ due, doneAt?, closedLabel?, soonDays, noun })` for go-live and review dates. |
| `cmReport.ts` | `CmReportData`, `CM_FIELDS`, `CM_TABLES`, `CM_TABLE_DEFS`, `CM_FIXED_FIELDS`, `CM_IMAGE_KEYS`, `CM_CHOICES`, `CM_SEVERITY_BY_PRIORITY`, `hasPlaceholder`, `isUnfilled`, `cmReportProblems`, `cmChecklist`, `cmResolutionSummary`, `cmReportDataSchema`, `cmReportSaveSchema`, `cmReportConfirmSchema`. |
| `richText.ts` | `decodeEntities`, `richToPlain(html, binds?)`, `parseRich(html, binds?)` → blocks of styled runs (paragraphs, lists, bold/italic/underline, `data-bind` shared fields). |

## `src/server/pdf/`

| File | Exports |
|---|---|
| `document.ts` | `PdfPage`, `PdfInfo`, `FONT_RESOURCE`, `buildPdf(pages, images, size, info)` — writes objects, xref and trailer. |
| `fonts.ts` | `FontKey` (`R`, `B`, `I`, `BI`), `FONT_NAMES` (Helvetica family), `encodeWinAnsi`, `textWidth`, `pdfString`. Common Unicode spaces/bullets are substituted; other characters outside Windows-1252 print as `?`. |
| `images.ts` | `PdfImage`, `UnsupportedImageError`, `parseDataUrl`, `decodeImage` (JPEG passthrough / PNG), `decodePng` (all filters, palette, alpha → SMask). |
| `logoNormalize.ts` | `encodePngRgba`, `fitRgbaToFixedCanvas`, `normalizeLogoDataUrl` — auto-trims outer whitespace/transparency and centers PNG logos onto a fixed 600 × 240 canvas. |
| `layout.ts` | `rgb`, `Run`, `Line`, `styleFont`, `wrap(runs, maxWidth, size)`, `Layout` (cursor, page breaks, drawing), table helpers `textItems`, `gapItem`, `drawTable` (row splitting, repeated headers). |
| `cmReportPdf.ts` | `reportDate(v, long?)` (Indonesian date formats), `renderCmReportPdf(data, info)` → `{ pdf, pages }` (two-pass render for the table of contents). |

## `src/db/`

| File | Purpose |
|---|---|
| `schema.ts` | Drizzle tables (see [Data model](data-model.md)). |
| `index.ts` | `pool` (pg Pool, `PG_POOL_MAX`, kept on `globalThis`), `db` (drizzle), re-exports the schema. |
| `seed.ts` | Upsert system roles by slug; first Super Admin from `ADMIN_*` when no users exist. |
| `reset.ts` | Drop every public table (`CONFIRM_RESET=yes`). |
