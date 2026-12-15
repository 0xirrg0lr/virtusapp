# Service Numbers

**Page:** `/services` (`src/app/services/page.tsx`) · **API:** `/api/services` · **Permissions:**
`services:read`, `services:write`, `services:delete`

**Code:** `src/server/services/serviceNumbers.ts` (CRUD, status sync), `serviceAssignments.ts` (what a
Service Type creates), `serviceView.ts` (how a row is presented), `maintenanceRecords.ts`
(`checkAmountsAgainstRecords`), `preventive.ts` (`syncPreventiveVisits`), rules in
`src/shared/serviceRules.ts`.

A Service Number is a customer contract or circuit. It is the root of the operational data: saving one
creates the Implementation project and the Corrective / Preventive records, and its prices and Recog status
drive the Dashboard and the product targets.

## Fields

| Field | Stored in | Rule |
|---|---|---|
| Service Number | `service_number` | 3–64 chars, trimmed, **upper-cased**, unique (409 if taken, also on a race via the unique index). |
| PID | `pid` | Optional project ID. |
| Customer | `customer_id` | Required. |
| Partner | `partner_id` | Optional (from Customers & Partners). |
| Service Name | `title` | 2–160 chars. |
| Service Type | `service_types` | See below. At least one. |
| SLA Tier | `sla_tier` | `24x7 Platinum` (default), `8x5 Gold`, `Standard`. Label only. |
| CM Option | `cm_option` | `Standard` (default), `Managed Service`, `Unlimited`. |
| Price Service | `install_price_idr`, `pm_price_idr`, `pm_count`, `cm_price_idr`, `cm_count`, total in `monthly_fee_idr` | See *Price breakdown*. |
| Status | `status` | **Automatic**, never an input. |
| Start / End Date | `start_date`, `end_date` | Valid dates; End ≥ Start. |
| Solution / Category | `solution_id`, `solution_category_id` | Category must belong to the solution. Changing the solution without sending a category clears the category. |
| Recog / Recog Date | `recog_status`, `recog_date` | `Recog` requires a date; `Not Recog` clears it. |
| Product | `product_id` | From Products & Solutions. Drives targets. |
| Assigned PIC | `pic_user_id` | Defaults to the person creating it. Becomes engineer / lead of everything the service creates. |
| Notes | `notes` | |

## Service Type

The form shows two boxes: **Installation** and **Maintenance**, and under Maintenance **Preventive** and
**Corrective**. Storage never contains "Maintenance": the form maps to a subset of
`["Installation", "Preventive", "Corrective"]` (`typesFromChoice` / `choiceFromTypes` in
`serviceRules.ts`).

Validation (`typeChoiceProblem`): choose Installation, Maintenance or both; Maintenance needs Preventive,
Corrective or both. The API requires `serviceTypes.length ≥ 1`. Read back as a summary like
`Installation + Maintenance (Preventive + Corrective)` (`serviceTypeSummary`).

## What saving does (auto-assignment)

`assignToMenus(service, addedTypes, actorId)` in `serviceAssignments.ts`, called after create and after
update with **only the newly ticked types**:

| Newly ticked | Result | Code |
|---|---|---|
| Installation | New Implementation project `IMP-…`: title `Installation — <service name>`, phase Kickoff, progress 0 %, the 5 default milestones, lead = PIC, customer/partner/product from the service. Target go-live = Start Date if still in the future, else empty. Lead gets the "assigned to you" email. | `createImplementation` |
| Preventive | Preventive record `PMR-…` created and its **PM amount** visits planned across the remaining contract (see [Preventive](preventive-maintenance.md#how-visits-are-planned)). Engineer gets one email listing the plan. | `ensureRecord("preventive")` + `planVisits` |
| Corrective | Corrective record `CMR-…` created with CM-amount empty tabs. Nothing else happens until a ticket is logged. | `ensureRecord("corrective")` |

Guarantees:
- **Never duplicates.** If the service already has an implementation / record of that kind, it is left
  alone and a note says so.
- **Unticking keeps history.** Removing a type does not delete its record; ticking it again reuses it.
- **Expired contracts add nothing.** If `end_date ≤ now`, a note explains nothing was created.
- **Never fails the save.** Errors become `notes` in the response; the service itself is saved.
- **Runs regardless of the saver's other permissions** (a user with only `services:write` still creates the
  implementation).

The API response is `ServiceSaveResponse = { item, assigned: [{ menu, code }], notes: string[] }`; the page
shows `assigned` and `notes` as a toast.

## Price breakdown

`servicePrice()` in `shared/serviceRules.ts` (used by the server and the form):

| Part | Counts when | Value |
|---|---|---|
| Installation | Installation ticked | `install_price_idr` |
| PM | Preventive ticked | `pm_price_idr` (a single price for the PM part; `pm_count` = number of visits) |
| CM | Corrective ticked | `cm_price_idr` (single price; `cm_count` = number of tickets) |
| Maintenance | | PM + CM |
| **Total (Price Service)** | | Installation + Maintenance → stored in `monthly_fee_idr` |

`priceBreakdown()` in `serviceNumbers.ts`:
- zeroes the parts of unticked types before saving;
- requires **PM amount ≥ 1** when Preventive is ticked;
- requires **CM amount ≥ 1** when Corrective is ticked **unless CM Option is Unlimited** (then `cm_count`
  is stored as 0);
- always computes the total itself (a total sent by a client is ignored).

Amounts are 0–60 (`MAINTENANCE_MAX_SLOTS`).

### Changing the amounts later

`checkAmountsAgainstRecords()` (before saving an update):
- **CM amount** can't go below the last CM tab already used (`max(sequence + tickets_used − 1)`), unless the
  option is Unlimited. Error: "CM 3 is already used, so the CM amount can't be lower than 3".
- **PM amount** can't go below the highest visit that is under way or done (status ≠ Scheduled, or
  completed before).

After a successful update where Preventive was already ticked and the PM amount changed,
`syncPreventiveVisits()`:
- **more visits** → plans the extra ones spread from the later of now / the last planned visit / Start Date
  to the End Date;
- **fewer visits** → moves untouched trailing `Scheduled` visits to the Recycle Bin (from the end), keeps any
  that are under way and adds a note.

### CM Option Unlimited

- No CM amount; the field shows *Unlimited*.
- The Corrective record always shows the tabs used so far **plus one** free tab, so a new tab appears
  each time a ticket is logged.
- Switching back to Standard / Managed Service requires a CM amount that covers the tickets already used.

## Status (automatic)

`serviceStatusOf({ endDate, recogStatus }, now)` (the End Date part alone is `serviceStatus(endDate, now)`):

| Condition | Status |
|---|---|
| `recog_status = 'Recog'` | **Closed** |
| `end_date ≤ now` | **Expired** |
| `end_date ≤ now + 3 calendar months` (`SERVICE_EXPIRING_MONTHS`, via `addMonthsUtc`) | **Expiring Soon** |
| otherwise | **Active** |

The list computes it live (`presentService`), every save stores it, and the scheduler
(`syncServiceStatuses`, every minute) rewrites the column so exports and SQL stay right.

Other "expiring" windows exist elsewhere and are **not** the same as the status (see
[Maintainer notes](../maintainer-notes.md)): Dashboard KPI = 30 days, notification bell = 30 days, Reports
"expiring services" = 45 days.

## Recog (revenue recognition)

Set by hand per service: **Not Recog** (default) or **Recog** + Recog Date. Used by:
- Dashboard → *Recog vs Not Recog*: count and total / installation / maintenance sums of each group.
- Product targets: a target is reached by the prices of the product's **Recog** services whose Recog Date
  falls within the target period (see [Products & Targets](products-targets-teams.md#targets)).
- Status: a Recog service is **Closed**, and all its Corrective / Preventive records become **PO/Closed**
  with today's date (`syncRecordStatuses()`); back to Not Recog, the service follows its End Date again and
  the records go back to BAST (if it was pressed) or OnGoing.

The Service Number form is the shared `ServiceWindow` component (Service Numbers page, and opened from a
record's General Info), shown as a full page like every record form.

## List page

Grid columns include number, PID, customer, partner, name, type summary, product, solution · category,
PIC, price, start/end, status, Recog. Filters: Service type, Status, Recog, search, and **My Items**
(PIC = me). Actions: New, Open, Delete (Recycle Bin), My Items.

## Delete

`deleteServiceNumber` → `moveToRecycleBin("service")`. The bin entry includes everything that cascades:
its maintenance records, their tickets / visits and CM reports. Implementations, POCs etc. that only *link*
to it are kept with the link blanked and re-linked on restore.

## Related tests

`tests/service-rules.test.ts` (pure rules) and the API tests *"Service numbers: price breakdown, Service
Type creates the records, status follows the End Date"* and *"CM Option Unlimited"*.
