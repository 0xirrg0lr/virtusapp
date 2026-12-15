# Preventive Maintenance

**Pages:** `/preventive` (record list), `/preventive/<recordId>?tab=info|<k>` (record)
**API:** `/api/maintenance/preventive/**` · **Permissions:** `maintenance:read`, `maintenance:write`,
`maintenance:delete`

**Code:** `src/server/services/preventive.ts` (visits, completion, checks), `maintenanceRecords.ts`
(records/tabs), `src/shared/pm.ts` (schedule state, current visit), `src/shared/serviceRules.ts`
(`spreadVisitDates`); UI in `RecordPage.tsx`, `PreventiveVisitPanel.tsx`, `GeneralInfo.tsx`.

## Concepts

- **Record** (`maintenance_records`, kind `preventive`, code `PMR-…`): one per Service Number, created when
  Preventive is ticked on the service. No New button.
- **Visits** (`preventive_maintenances`, code `PM-…`): `Preventive 1 … N`, N = the service's **PM amount**.
  All N are planned up front when the record is created.
- **Tabs unlock in order**: Preventive *k* can be edited/completed only once Preventive *k-1* is
  **Completed** (`assertUnlocked()`).
- **General Info** works as on a Corrective record: the Service Number opens as a full page over the record,
  and the record has a **Status** (OnGoing → BAST via the **BAST** button,
  `POST /api/maintenance/preventive/records/:id/bast` → PO/Closed when the service is Recog) with its
  **Date**; the Preventive list shows the same Status / Date (the next visit's status is *Visit Status*).
  See [Corrective Maintenance → Record page](corrective-maintenance.md#record-page).
- **Only the current visit is active**: the lowest not-completed visit on each record. Later visits wait —
  no reminders, no overdue alerts, not counted in the sidebar badge, the bell or the dashboard. The rule exists
  twice and must stay identical: `isCurrentVisit` (SQL, `preventive.ts`) and `currentVisitIds()` (JS,
  `shared/pm.ts`).

## How visits are planned

`spreadVisitDates(from, end, n)`: the period from `from` to the End Date is cut into *n* equal parts and
visit *k* is placed in the **middle** of part *k*, at **09:00 WIB** (02:00 UTC). Four visits in a year land
around mid-Feb, mid-May, mid-Aug, mid-Nov — never on the contract's first or last day.

- On record creation (`assignToMenus`): `from` = later of now and Start Date.
- `planVisits()` inserts each visit with: title `Preventive k — <service name>`, description
  `Preventive visit k of N for service number …`, status Scheduled, category Other / General, the 4 default
  checklist steps (`PM_DEFAULT_CHECKLIST`), customer/service/product from the Service Number, engineer = PIC
  (or the actor), and a `frequency` **label** chosen as the standard frequency closest to the actual spacing.
- Each visit gets an Activity entry `Visit Scheduled`; the engineer gets **one** email listing all planned
  visits.

### PM amount changes
See [Service Numbers → Changing the amounts later](service-numbers.md#changing-the-amounts-later):
increasing it plans extra visits after the last planned one; decreasing it moves untouched trailing
Scheduled visits to the Recycle Bin and keeps any that are under way. It can't go below a visit that is under
way or done. Visits on a record **can't be deleted one by one** (`deletePreventive` refuses) — change the PM
amount instead.

## Working a visit

`PATCH /api/maintenance/preventive/:id` (`preventiveUpdateSchema`: title, description, frequency, status,
scheduledDate, category, subcategory, completionNotes, checklist, assigneeId) → `updatePreventive()`:

- Refused while the tab is locked.
- Status can be set to Scheduled / In Progress / Verification; **Completed only through Complete**.
- Category / item type must match `PM_CATEGORIES` (e.g. `Power & Facility / UPS`). The UI offers standard
  checklists per item type (`PM_CHECKLIST_TEMPLATES`), editable.
- A new `scheduledDate` **re-arms** the 24 h reminder and the overdue alert.

`recordChanges()` logs `Status Change`, `Rescheduled` (+ email to engineer), `Category Change`,
`Assignment` (+ email to the new engineer).

## Completing a visit

`POST /api/maintenance/preventive/:id/complete` (`{ completionNotes ≥ 5, scheduleNext, nextScheduledDate?,
notifyCustomer }`) → `completePreventive()`:

1. Tab must be unlocked; visit not already completed; customer email must exist if notifying.
2. Status Completed, `last_completed_at = now`, findings & actions saved.
3. Activity `Completed (x/y checks done)`, listing unticked steps. The UI warns before completing with
   unticked steps.
4. Optional **PM report email** to the customer contact: checklist with [x]/[ ], findings & actions.
5. Completing a visit unlocks the next tab, which becomes the current visit.

`scheduleNext` only applies to legacy **stand-alone** visits (no `record_id`): it creates the next visit
`nextVisitDate(scheduledDate, frequency)` later. The record UI always sends `scheduleNext: false`.

Completed visits are **not reopened** — a problem found later is a Corrective ticket. The completion notes stay
editable.

## Schedule state

`pmScheduleInfo()` in `shared/pm.ts` (list, tab, bell):

| State | When | Label |
|---|---|---|
| `upcoming` | More than 3 days ahead (`PM_DUE_SOON_DAYS`) | *Due in 12d 3h* |
| `due-soon` | Within 3 days | *Due in 20h* |
| `due-today` | Scheduled time passed, same day (24 h grace) | *Due today* |
| `overdue` | More than 24 h after the scheduled time | *Overdue 2d 1h* |
| `on-time` / `late` | Completed within / after scheduled + 24 h | *Done on time* / *Done 3h late* |

List filters: *Visits to do*, *Due in 7 days*, *Overdue*, *All records*.

## Automatic alerts

`runPmChecks()` (every minute), **current visits only**:
- **Reminder**: scheduled within the next 24 h → email to the engineer, once per date (`reminder_sent_at`).
- **Overdue**: scheduled more than 24 h ago and not completed → Activity `Overdue` + email to engineer and
  all managers, once per date (`overdue_notified_at`).

## Reporting

Reports → *PM compliance* = completed-or-in-Verification visits ÷ visits that are **due** (scheduled date
passed) or completed. Planned future visits don't count against compliance.

## Related tests

`tests/service-rules.test.ts` (visit spreading, current visit) and API test *"Preventive: visits planned over
the contract, unlock in order, current-visit alerts, PM amount changes"*.
