# Dashboard, Reports & Notifications

## Dashboard (`/`)

**API:** `GET /api/dashboard` (`dashboard:read`) → `getDashboard(user)` in
`src/server/services/dashboard.ts`. One round trip returns everything; the request also triggers the
scheduled checks (at most once a minute, `runScheduledChecksQuietly`).

### KPI boxes
Two rows of boxes (`KpiStrip`, two per row on small screens) above the tabs.

Top row — what is open:

| Box | Value | Note | Opens |
|---|---|---|---|
| Open CM | CM tickets not Resolved/Closed | "*n* critical" (red) or "*n* resolved" | `/corrective` |
| Open PM | **Current** preventive visits (one per record, see [Preventive](preventive-maintenance.md#concepts)) | "*n* overdue" (warning) or completed visits | `/preventive` |
| Open Implementation | Implementations not yet Go-Live | "*n* past target go-live" (warning) or live count | `/implementations` |
| Open POC | POCs not decided (outcome not Success / Dropped) | "*n* review overdue" (warning) or approved count | `/poc` |

Bottom row — the current year (`year` in the payload is the server's year):

| Box | Value | Note | Opens |
|---|---|---|---|
| Total Products Target *year* | Σ Products targets of *year* the user may see (all, or their assigned products) | achieved (License prices of Recog services in the period) and % — both value & note colored by achievement: `< 50%` red, `50%–99%` orange, `≥ 100%` green | *Target Product & Services* tab |
| Total Services Target *year* | Σ Services targets of *year* | achieved (Installation + Maintenance prices) and % — colored `< 50%` red, `50%–99%` orange, `≥ 100%` green | *Target Product & Services* tab |
| Recog *year* | Σ total price of services with a Recog Date in *year* (`recognition.recogThisYear`) | count + % of combined year target (`Products + Services`), colored `< 50%` red, `50%–99%` orange, `≥ 100%` green | `/services` |
| Not Recog | Σ total price of services not yet Recog (any year) | count (warning when any) | `/services` |

The two Recog boxes need `services:read`.

### Tabs
| Tab | Content |
|---|---|
| **Overview** | Four stacked bar charts grouped by assigned user/PIC (Open vs Done): *Implementation Status* (Open vs Live), *POC Status* (Open vs Decided), *Preventive Maintenance* (current Open vs Completed visits), and *Corrective Maintenance* (Open vs Resolved tickets). |
| **Target Product & Services** | `TargetsPanel` — see [Products & Targets](products-targets-teams.md#dashboard-target-product--services). |
| **Maintenance** | *Open incidents* (4 most recent tickets) and *Upcoming preventive maintenance* (next 4 current visits). |
| **Alerts & Reminders** | Scheduled reminders (next 5 events) and the 6 most recent email log entries. |

Metrics behind the boxes: `openCorrective`, `criticalOpen`, `resolvedCorrective`, `activePm`, `overduePm`,
`completedPm`, `activeImplementations`, `lateImplementations`, `liveImplementations`, `activePocs`,
`overduePocs`, `approvedPocs`. Other metrics returned (some unused by the page): `activeServices`,
`expiringServices`, `activeServiceValueIdr`, `healthRatePct` = (all CM+PM+POC − open CM) ÷ all, or a
fixed 92 when there is no data; `totalCustomers`, `totalPartners`, `totalProducts`, `scheduledEvents`,
`totalOpenTasks`.

## Reports (`/reports`)

**API:** `GET /api/reports` (`reports:read`) → `getReportSummary()`; CSV and email need `reports:export`.
**Code:** `src/server/services/reports.ts`

| Section | Computation |
|---|---|
| Summary | customers, services, Σ service price, **PM compliance %**, average implementation progress, **POC success %** (outcome Success or Approved ÷ all POCs), total and closed pipeline value, alerts in the last 25 log rows. |
| Corrective Maintenance by Stage | Count per status; by severity. |
| Incidents by Category | `category / subcategory` → total and open, sorted by total. **SLA met %** = finished tickets resolved on/before due ÷ finished tickets with a due date (null when none). |
| Pipeline Revenue Forecast | Count and value per stage. |
| Contracts Expiring Within 45 Days | Services whose End Date is ≤ 45 days away — note this list also includes already-expired services (no lower bound). |
| Alert Audit Trail | Latest 25 `email_alert_logs`. |

**PM compliance** = visits Completed or in Verification ÷ visits that are due (scheduled date passed) or
Completed; 100 % when nothing is due.

### CSV export
`GET /api/reports?format=csv&scope=all|corrective|preventive|services|pipeline` → `buildReportCsv(scope)`,
`virtusms-<scope>-report.csv`. One header row
`SECTION,CODE,TITLE,STATUS,SEVERITY_OR_TIER,VALUE_OR_PROGRESS,DATE`, then rows per section:

| Section | STATUS | SEVERITY_OR_TIER | VALUE_OR_PROGRESS | DATE |
|---|---|---|---|---|
| Corrective Maintenance | status | severity | root cause | SLA due date |
| Preventive Maintenance | status | frequency | `x/y checks` | scheduled date |
| Service Number | computed status | SLA tier | total price (formatted) | end date |
| Pipeline Deal | stage | probability % | deal value | expected close |

The header row is only written when the corrective section is included (`scope=all|corrective`).
Cells are escaped with `escapeCsvCell()`. Grids also have their own client-side CSV export
(`DataGrid` `exportName`).

### Email digest
`POST /api/reports` `{ recipients: email[] ≥ 1, subject? }` → `emailReportDigest()` sends a plain-text
summary (open/total CM, completed/total PM, service count and total price, closed pipeline value) through
`sendAlertEmail()` and returns the delivery result.

## Notification bell

**API:** `GET /api/notifications` (any signed-in user) → `getNotifications(user)` in
`src/server/services/notifications.ts`; UI `src/components/NotificationBell.tsx`.

Items are only included for modules the user can read, use the **same state helpers** as the lists and the
alert emails (`slaInfo`, `pmScheduleInfo`, `deadlineInfo`), and are sorted critical first, then by the
soonest deadline:

| Module (permission) | Included when | Level | Opens |
|---|---|---|---|
| Corrective (`maintenance:read`) | Open ticket SLA `breached` / `at-risk` | critical / warning | `/corrective/<record>?open=<ticket>` |
| Preventive (`maintenance:read`) | Current visit `overdue` / `due-today` / `due-soon` | critical / warning | `/preventive/<record>?open=<visit>` |
| Implementation (`delivery:read`) | Not live, go-live `overdue` / `due-soon` (7 days) | critical / warning | `/implementations?open=<id>` |
| POC (`delivery:read`) | Undecided, review `overdue` / `due-soon` (3 days) | critical / warning | `/poc?open=<id>` |
| Service (`services:read`) | End Date within the next 30 days | warning | `/services?open=<id>` |

Response: `{ items: NotificationItem[], counts: { critical, warning } }`. The bell refreshes every 60 s.
Clicking an item navigates to `<path>?open=<id>`, or — when that page is already open — dispatches the
`vms:open-record` window event instead; `useOpenFromLink()` (and `RecordPage` for maintenance records) then
opens the record once the list has loaded.

## Sidebar badges

`GET /api/lookups` (any signed-in user) returns, with the dropdown data, `badges`:
- `corrective` — open CM tickets
- `preventive` — open **current** visits
- `pipeline` — deals not closed
- `events` — scheduled reminders

`AuthProvider` loads lookups after sign-in; pages call `refreshLookups()` after changes.
