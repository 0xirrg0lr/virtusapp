# Corrective Maintenance

**Pages:** `/corrective` (record list), `/corrective/<recordId>?tab=info|<k>` (record),
`/corrective/<recordId>/report/<ticketId>` (CM report editor)
**API:** `/api/maintenance/corrective/**` · **Permissions:** `maintenance:read`, `maintenance:write`,
`maintenance:delete`

**Code:** `src/server/services/corrective.ts` (tickets, lifecycle, SLA checks),
`maintenanceRecords.ts` (records, tabs, locking), `cmReports.ts` (CM report + PDF), `src/server/pdf/*`,
`src/shared/sla.ts`, `src/shared/cmReport.ts`; UI in `src/components/maintenance/RecordPage.tsx`,
`CorrectiveTicketPanel.tsx`, `GeneralInfo.tsx`, `CmReportEditor.tsx`, and `src/report/cm-report.html`.

## Concepts

```mermaid
flowchart LR
  SN[Service Number<br/>Corrective ticked<br/>CM amount = N] -->|saved| R[Corrective record CMR-…]
  R --> T1[CM 1] --> T2[CM 2] --> T3[...] --> TN[CM N]
  T1 -. "unlocks when CM 1 is Resolved/Closed" .-> T2
```

- **Record** (`maintenance_records`, kind `corrective`): one per Service Number, created automatically when
  Corrective is ticked on the service. There is **no New button** on the Corrective page.
- **Tabs**: `General Info | CM 1 | … | CM N`, N = the service's CM amount. With CM Option *Unlimited*,
  N = tabs used so far + 1.
- **Ticket** (`corrective_maintenances`): an incident logged on a tab. It has its own code `CM-YYYY-###`,
  SLA clock, lifecycle, Activity History and optionally a CM report.

## Record list (`/corrective`)

`GET /api/maintenance/corrective/records` → `listCorrectiveRecords()`: one row per record with the
service info, `quota` (tabs), `used` (CM tickets used, counting multi-ticket problems), `done` (used tickets
that are Resolved/Closed) and `current` (lowest open ticket). Filters: *Open tickets*, *SLA breached*, *All
records*. Opening the list also triggers the scheduled checks (at most once a minute).

## Record page

`GET /api/maintenance/corrective/records/:id` → `getCorrectiveRecord()` returns
`{ record, slots: [{ sequence, item, locked, part }] }`.

- **General Info** (read-only): Service Number (opens the Service Number form as a full page over the
  record, `ServiceWindow`; closing returns to the record, saving reloads it), PID, customer, partner, product, PIC, Service Type,
  contract, service status, CM price and amount, progress, the record's **Status** and **Date** (below),
  and the **finished tickets** with a *Download* link for their CM report PDF.
- **Record Status** (`maintenance_records.status`, `RECORD_STATUSES`), never typed in:
  - `OnGoing` — every new record (or `PO/Closed` straight away when its service is already Recog);
  - `BAST` — the **BAST** button at the top right of General Info
    (`POST /api/maintenance/corrective/records/:id/bast`, `maintenance:write`, `markBast()`), only from
    OnGoing and only once; the button is then disabled;
  - `PO/Closed` — when the Service Number is set to **Recog** (`syncRecordStatuses()` from
    `updateServiceNumber`). Setting it back to Not Recog returns the record to BAST if `bast_at` is set,
    otherwise OnGoing.
  **Date** (`status_date`) is the day the status last changed (null on older rows = `created_at`). The
  Corrective list's **Status** / **Date** columns show the same values; the current ticket's status is in
  *Ticket Status*. The same applies to Preventive records.
- **Tab locking** (`slots()` in `maintenanceRecords.ts`, enforced again by `assertUnlocked()` in
  `corrective.ts`): tab *k* is locked unless the ticket covering tab *k-1* is Resolved or Closed. Tabs that
  belong to the same multi-ticket problem are never locked against each other. Locked tabs are greyed in the
  UI, and every write/action API refuses them with "CM k is locked until CM k-1 is resolved or closed".
- Deep links: `?tab=<k>`; the notification bell uses `?open=<ticketId>` and the page jumps to that ticket's tab.

## Logging a ticket

Fill the open tab and press **Log CM k**. Layout:

| | | |
|---|---|---|
| Corrective Title | Category | Status |
| Symptom & Description | Sub Category | Assigned Engineer |
| | Priority | Source |
| | SLA Target | Escalation Partner |

then Root Cause Analysis and Resolution Detail. A dialog then asks **how many CM tickets the problem uses**
(1 … tickets still available, shown as *Tickets available: N of Q* or *Unlimited*) and **why** (≥ 5 chars).

`POST /api/maintenance/corrective` (`correctiveCreateSchema`: ticket fields + `recordId`, `sequence`,
`ticketsUsed`, `ticketsReason`) → `createCorrective()`:

1. Resolution detail required if the initial status is Resolved/Closed; category/subcategory must match
   `CM_CATEGORIES`.
2. `checkTabsFree()`: tabs `sequence … sequence+ticketsUsed−1` must be within the CM amount (skipped for
   Unlimited) and not used by another ticket (409 otherwise).
3. `assertUnlocked()` on `sequence`.
4. Insert with: customer, service, product **from the Service Number**; partner = the one chosen or the
   service's; engineer = chosen, else the service PIC, else the actor; `due_date` = given SLA target or
   `defaultSlaDue(severity)` (Critical 4 h, High 8 h, Medium 24 h, Low 72 h).
5. A unique-index race on `(record_id, sequence)` becomes 409 "CM k was just logged by someone else".
6. Activity: `Ticket Logged`; email to the engineer ("… has been logged and assigned to you").

### One problem, several tickets

A problem that uses 2 tickets is logged once on CM *k* and also fills CM *k+1*; that tab shows the same
details read-only (*with CM k*, `part = 2`). It counts as 2 of the CM amount, the CM amount on the service
can't drop below its last tab, and the tab after the last one it uses opens when it is resolved. The tab label
is `CM k–(k+n−1)` (`tabLabel()`).

### Update Ticket

`POST /api/maintenance/corrective/:id/tickets` (`{ ticketsUsed, ticketsReason }`) → `updateTicketsUsed()`:
- **More** tickets: the free tabs right after it must be available within the CM amount.
- **Fewer** tickets: only allowed while no ticket exists on a later tab ("CM tabs stay in order").
- Same count: just updates the reason.
- Not allowed on Closed tickets. Logged as `Tickets Used` in Activity History.

## Editing

`PATCH /api/maintenance/corrective/:id` (`correctiveUpdateSchema`, all fields optional) →
`updateCorrective()`. Refused when the ticket is **Closed** or its tab is locked. Changing `dueDate` re-arms
the SLA breach alert. `recordChanges()` logs and notifies:

| Change | Activity category | Email |
|---|---|---|
| Status | `Status Change` / `Resolution` / `Closed` | — |
| Priority | `Priority Change` | engineer |
| Category / subcategory | `Category Change` | — |
| Engineer | `Assignment` | new engineer |

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> Reported
  Reported --> Diagnosing
  Diagnosing --> InRepair: In Repair
  InRepair --> Resolved: Resolve / CM report Confirm
  Reported --> Resolved
  Diagnosing --> Resolved
  Resolved --> Closed: Close (customer confirmed)
  Resolved --> Diagnosing: Reopen (reason, fresh SLA)
  Closed --> [*]
```

| Action | Endpoint | Rules | Side effects |
|---|---|---|---|
| **Resolve** | `POST …/:id/resolve` `{ resolutionDetail ≥ 5, notifyCustomer }` | Tab unlocked; not already Resolved/Closed; customer email must exist if notifying. | Status Resolved, `resolved_at`; Activity `Resolution`; email engineer; optional email to customer contact (with the PDF when resolved from the CM report). |
| **Close** | `POST …/:id/close` `{ note? }` | Only from Resolved. | Status Closed, `closed_at`; Activity `Closed` (note or "Customer confirmed the resolution."). |
| **Reopen** | `POST …/:id/reopen` `{ reason ≥ 5 }` | Only from Resolved (never from Closed). | Back to **Diagnosing**, clears resolved/closed, `reopen_count + 1`, **new SLA** = default for its priority from now, escalation and breach flags cleared; Activity `Reopened`; email engineer. Tabs after it lock again until it is resolved. |
| **Delete** | `DELETE …/:id` (`maintenance:delete`) | Not Closed; only the **last** ticket of the record ("Delete CM k first"). | Recycle Bin (with its CM report). |

**Closed is final** (`assertNotClosed()`): no edit, Update Ticket, Reopen, Delete or CM report change. The
report can still be viewed and downloaded.

In the UI, the **Resolved** button at the top of a tab opens the CM report page rather than calling
`/resolve` directly; Close and Reopen open inline on the tab.

## SLA

`slaInfo()` in `src/shared/sla.ts` (shared by the list countdown, the tab, the bell and reports):

| State | When |
|---|---|
| `none` | No SLA target. |
| `on-track` | Open, more than 25 % of the SLA window left. |
| `at-risk` | Open, less than 25 % of the window (from `created_at` to `due_date`) left. |
| `breached` | Open and past `due_date`. |
| `met` / `missed` | Resolved/Closed on/before or after `due_date` (by `resolved_at`). |

Automatic alerts (`runSlaChecks()`, every minute — see [Scheduler](../scheduler-and-alerts.md)):
- **Critical escalation**: Critical ticket still open longer than *Critical Escalation (Minutes)*
  (`ops_preferences.autoEscalateCriticalMinutes`, default 30) → email to all active Super Admins and Service
  Managers + engineer, once (`escalated_at`).
- **SLA breach**: open ticket past `due_date` → email to engineer + managers, once (`sla_breach_notified_at`).

## CM report

The *Laporan Corrective Maintenance* — an Indonesian-language report following the company Word template —
is filled in inside the app and turned into a PDF on the server.

```mermaid
sequenceDiagram
  participant U as Engineer
  participant E as CmReportEditor (page)
  participant F as iframe: cm-report.html
  participant API as /api/maintenance/corrective/:id/report
  U->>E: Resolved (on the CM tab)
  E->>API: GET → { ticket, editable, locked, data | null, meta, prefill }
  E->>F: cm:setData (saved draft or prefill), cm:setLocked(fixed keys)
  U->>F: types values
  F-->>E: cm:change (debounced) / cm:activity (keep-alive)
  E->>API: PUT { data }  (autosave every 2.5 s)
  U->>E: Confirm
  E->>API: POST /confirm { data, notifyCustomer }
  API->>API: cmReportProblems() → 400 with list if incomplete
  API->>API: renderCmReportPdf() → store pdf, resolve ticket
  API-->>E: { item, meta, pages, resolved }
  E->>U: download PDF, back to the CM tab
```

### Data
`CmReportData = { version?, updatedAt?, fields: Record<string,string>, images: Record<string,dataURL>,
tables: { revisions, servers, timeline, actions, postcheck, shots } }` (`src/shared/cmReport.ts`).

- `CM_FIELDS` lists every field in document order. `fixed: true` fields are template text (titles, headings,
  standard paragraphs) — the app locks them in the editor. `custSignDate` is optional (the customer signs later).
- `CM_TABLE_DEFS` defines each table's columns and minimum rows (1 for all except `shots`, 0).
- Images (logos, signatures, screenshots) are PNG or JPEG data URLs, ≤ ~9 MB each; logos (`logoCustomer` and
  `logoVendor`) are auto-trimmed and centered into a fixed **600 × 240 px** canvas (matching the identical
  `2.0 in × 0.8 in` cover slots), while screenshots are downsized to 1800 px. The whole JSON is limited to
  40 M characters (413 otherwise).

### Prefill (`buildPrefill()`)
A new report starts from the ticket: customer, product (or service name), ticket code, execution date/start
(from `reported_at`, WIB), end time (now, if same day), severity (`Critical→P1 … Low→P4`), root cause,
approver organisation, customer contact as signer, engineer name/title as vendor signer, today's date, a
problem paragraph from the description, two revision rows and a 4-step timeline. The **Virtus logo**
(`public/images/virtus-logo-full.png`) is put in the vendor logo slot, and the **customer's logo**
(`customers.logo`, uploaded in Customers & Partners) in the customer logo slot, of any report whose slot is
empty (`withLogos()`, on read and on Confirm).

### Completeness (`cmReportProblems()`)
Confirm is refused (400, `details.problems`) while any required field or table cell is:
- empty, or
- still a template hint (`[Nama Perusahaan Customer]`, any `[… xxx …]` mask — `hasPlaceholder()`), or
- not a valid `YYYY-MM-DD` / `HH:MM` / `YYYY-MM-DDTHH:MM` for date/time cells, or
- a screenshot row without a picture.

The editor's **What to fill in** list (`cmChecklist()`) shows each value as done / missing / optional;
clicking jumps to it (`cm:focus`), and missing ones are outlined red (`cm:highlight`).

### Confirm (`confirmCmReport()`)
1. Ticket must not be Closed and its tab must be unlocked.
2. Validate completeness; check customer email if notifying.
3. `renderCmReportPdf()` → A4 PDF: cover, document control + contents (page numbers from a first pass), BAB
   1–7 one per page, running header and *CONFIDENTIAL — customer & vendor | Halaman X dari Y* footer. Pictures
   that can't be decoded print as a note instead of failing.
4. Upsert `corrective_reports` with data, PDF, file name `CM-Report-<ticket>.pdf`, pages, confirmer.
5. Activity `CM Report` ("confirmed" or "updated").
6. If the ticket was still open → `resolveCorrective()` with `cmResolutionSummary()` (root cause, numbered
   actions, post-check OK count, PDF name) as the resolution detail; the customer email gets the PDF attached.
   If it was already resolved → optional "Updated Corrective Maintenance report" email with the PDF.

Confirming again (after a correction or a reopen) regenerates the PDF. `meta.outdated` is true when the draft
was saved after the last Confirm.

### Download
`GET /api/maintenance/corrective/:id/report/pdf` returns the stored PDF (`Content-Disposition: attachment`,
`no-store`). Linked from the tab's **CM Report** button and the General Info table.

### PDF engine
`src/server/pdf/`: `document.ts` (minimal PDF 1.4 writer), `fonts.ts` (standard Helvetica family, WinAnsi
encoding — no font embedding), `images.ts` (JPEG passthrough; PNG decoded with all row filters, alpha → soft
mask), `layout.ts` (word wrap, page breaks, tables that repeat headers across pages), `cmReportPdf.ts`
(the report itself). Rich-text fields use a small HTML subset parsed by `src/shared/richText.ts`.

### Editor file
`src/report/cm-report.html` is a standalone editor (works offline in a browser too). The app serves it at
`GET /api/maintenance/corrective/report-template` (`X-Frame-Options: SAMEORIGIN`) with
`?storage=off&toolbar=off`. Its postMessage API is documented in [`src/report/README.md`](../../src/report/README.md).
When the template changes, keep `CM_FIELDS` / `CM_TABLE_DEFS` / `PLACEHOLDERS` in `cmReport.ts` and the
PDF renderer in step.

## Categories and sources

`CM_CATEGORIES` (constants): Network, Security, Server & Storage, Application, Account & Access, Email &
Collaboration, Power & Facility, Other — each with subcategories. Sources: Phone, Email, Portal, WhatsApp,
Monitoring Alert, Walk-in. Reports shows incidents by category and the SLA-met rate.

## Related tests

API suite: *"Corrective: resolution detail, activity history"*, *"record tabs unlock in order, SLA default &
breach alert, resolve → reopen → close (final)"*, *"one problem uses several CM tickets; CM report → Confirm →
PDF"*, *"Update Ticket"*. Pure: `tests/cm-report.test.ts`.
