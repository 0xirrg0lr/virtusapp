# Implementations, POC & Pipeline

## Implementations

**Page:** `/implementations` · **API:** `/api/implementations` · **Permissions:** `delivery:read`,
`delivery:write`, `delivery:delete` · **Code:** `src/server/services/implementations.ts`

Project rollouts: one project per installation, usually created automatically when a Service Number gets
**Installation** ticked (see [Service Numbers](service-numbers.md#what-saving-does-auto-assignment)), or by
hand with **New**.

| Field | Notes |
|---|---|
| Code | `IMP-YYYY-###` |
| Title, Description | |
| Project type | `Network Deployment`, `Security Deployment`, `Data Center / Cloud`, `Software Rollout`, `Managed Service Onboarding`, `Migration / Upgrade`, `Other` |
| Phase (`status`) | `Kickoff` → `Configuration` → `UAT / Staging` → **`Go-Live`** (only via Go-Live) |
| Progress % | 0–100; ticking milestones moves it in the UI |
| Milestones | jsonb list; new projects get `Kickoff & design sign-off`, `Configuration complete`, `UAT passed`, `Production cut-over`, `Handover to support` |
| Blocker | Free text; saving a new blocker alerts people |
| Target go-live | Date with countdown |
| Customer / Partner / Service Number / Product / Lead | Service Number must belong to the chosen customer (`checkServiceBelongsToCustomer`) |

**Create / update** (`createImplementation`, `updateImplementation`):
- Setting status `Go-Live` directly is refused ("Use Go-Live to finish a project").
- Lead defaults to the creator; lead gets an "implementation assigned to you" email (also on lead change).
- Activity: `Project Created`, `Phase Change`, `Target Changed`, `Milestone` (one per newly completed
  milestone), `Blocker Raised` / `Blocker Cleared`, `Assignment`.
- **Blocker raised or changed** → email to the lead and all managers (`BLOCKER: …`).
- A changed target go-live re-arms the reminder and late alert.

**Go-Live** (`POST /api/implementations/:id/go-live`, `{ handoverNotes ≥ 5, notifyCustomer }`):
status Go-Live, progress 100 %, `go_live_at`, blocker cleared, **all milestones marked complete**
(the open ones are listed in the Activity entry), email to lead + managers, optional "is now live" email to
the customer contact. A live project is not reopened.

**Deadline state** (`deadlineInfo()`, `shared/deadline.ts`): upcoming → due-soon (≤ 7 days,
`IMPL_DUE_SOON_DAYS`) → overdue (target day fully passed) / on-time / late.

**Automatic alerts** (`runImplChecks()`): reminder to the lead 7 days before the target go-live (once); a
one-time `LATE:` alert to lead + managers when the target day has passed and the project isn't live.

List filters: Active projects, Go-live in 7 days, Late, Blocked, Live, All projects.

## POC (Proof of Concept)

**Page:** `/poc` · **API:** `/api/poc` · **Permissions:** `delivery:*` · **Code:** `src/server/services/poc.ts`

| Field | Notes |
|---|---|
| Code | `POC-YYYY-###` |
| Stage (`status`) | `Scoping` → `Active Trial` → `Evaluation` → **`Approved`** (only via Decide → Success) |
| Outcome | `Pending` → `Success` / `Extended` / `Dropped` (only via Decide) |
| Success criteria | Required text |
| Evaluation score | 0–100 % |
| Start date | Defaults to now |
| Target review date | Countdown; reminders |
| Customer / Partner / Product / Lead | |

Create/update refuse `status = Approved` and any non-`Pending` outcome (`guardDecisionFields`). Once the POC
is decided, its stage and outcome can no longer change (other fields stay editable). Creating — and changing
the lead — emails the lead. Updates log `Stage Change`, `Score`, `Review Rescheduled` and `Assignment`; a new
review date re-arms the reminder and overdue alerts.

**Decide** (`POST /api/poc/:id/decide`, `pocDecideSchema`):

| Outcome | Effect |
|---|---|
| **Success** | Outcome Success, stage **Approved**, `decided_at`. Optional `createDeal` → a pipeline deal `PIP-…` in **Negotiation**, probability 60 %, value `dealValueIdr`, same customer/partner/product, owner = POC lead. |
| **Extended** | Requires `newReviewDate`. Stage back to Active Trial, new review date, `extended_count + 1`, reminder/overdue flags cleared. Still open. |
| **Dropped** | Outcome Dropped, `decided_at`. Finished. |

Every decision: Activity `Decision: <outcome>`, email to lead + managers, optional customer email. Success
and Dropped are final (`isPocFinished`).

**Automatic alerts** (`runPocChecks()`): reminder to the lead 3 days before the review date
(`POC_DUE_SOON_DAYS`); one-time overdue alert to lead + managers once the review day has passed undecided.

List filters: Active POCs, Review in 3 days, Review overdue, Approved, Dropped, All POCs.

## Pipeline

**Page:** `/pipeline` · **API:** `/api/pipeline` · **Permissions:** `pipeline:read`, `pipeline:write`,
`pipeline:delete` (Service Manager & Account Lead read/write, Viewer read) · **Code:**
`src/server/services/pipeline.ts`

Sales / renewal deals: `PIP-YYYY-###`, title, description, stage `Contacted` → `Negotiation` →
`Offer Sent` → `Deal Closed`, deal value (IDR), win probability %, expected close date, customer, partner,
product, owner (defaults to the creator).

- Creating or moving a deal to **Deal Closed** sets probability to 100 % (unless a probability is sent
  explicitly on update).
- Pipeline has comments (simple notes thread) but **no** automatic emails or Activity History entries.
- Grid actions: New, Open, **Advance** (next stage), Delete, *My Items* (owner = me), stage filter.
- Reports *Pipeline Revenue Forecast* and a pipeline section in the CSV
  export; the email digest includes closed pipeline value.
- A POC decided as Success can create its deal directly.

## Related tests

API suite: *"Implementations: blocker alert, reminder & late alert, Go-Live with handover"*, *"POC: decision
guard, review alerts, extend, approve → pipeline deal"*, and the CRUD test.
