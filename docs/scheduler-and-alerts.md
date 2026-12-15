# Scheduler & automatic alerts

## The loop

`src/instrumentation.ts` (Next.js instrumentation hook, Node runtime only) starts once per process:

```
8 s after boot, then every 60 s:
  processDueEvents()        src/lib/mailer.ts                 scheduled reminder emails
  runScheduledChecks()      src/server/services/monitoring.ts
    ├─ runSlaChecks()       corrective.ts      Critical escalation + SLA breach
    ├─ runPmChecks()        preventive.ts      24 h visit reminder + overdue visit
    ├─ runImplChecks()      implementations.ts 7-day go-live reminder + late go-live
    ├─ runPocChecks()       poc.ts             3-day review reminder + overdue review
    └─ syncServiceStatuses() serviceNumbers.ts Closed (Recog) / Active / Expiring Soon / Expired column
```

Errors inside a tick are swallowed so the server keeps running (e.g. before the schema is pushed).
`GET /api/health` reports `schedulerActive` and `schedulerLastBeat`.

### Other triggers
The same checks also run:
- **Opportunistically** when these lists load: Dashboard, Corrective (tickets and records), Preventive
  (visits and records), Implementations, POC — via `runScheduledChecksQuietly()`, rate-limited to once per
  60 s per process (`lastRun` in `monitoring.ts`). Failures are logged, never returned to the user.
- **Run Due Reminders** on the Events page: `POST /api/events/process` with no body (`events:dispatch`) runs
  `processDueEvents()` and `runScheduledChecks()` and returns the counts.

There is **no** external cron endpoint (one existed for the earlier Vercel deployment and was removed; some
comments still mention cron).

### Idempotency
Each alert is guarded by a timestamp column. A check selects candidates whose flag is null, then *claims*
each row (`UPDATE … SET flag = now() WHERE id = ? AND flag IS NULL RETURNING id`) and only sends when the claim
succeeded. Overlapping runs (loop + page load + button) therefore send at most once.

| Check | Candidates | Flag | Re-armed when |
|---|---|---|---|
| Critical escalation | `severity = Critical`, not Resolved/Closed, created ≥ *Critical Escalation (Minutes)* ago | `escalated_at` | Ticket reopened |
| SLA breach | not Resolved/Closed, `due_date ≤ now` | `sla_breach_notified_at` | SLA target changed, ticket reopened |
| PM reminder | **current** visit, not Completed, scheduled in (now, now+24 h] | `reminder_sent_at` | Visit rescheduled |
| PM overdue | **current** visit, not Completed, scheduled ≤ now−24 h | `overdue_notified_at` | Visit rescheduled |
| Go-live reminder | not live, target in (now, now+7 d] | `reminder_sent_at` | Target go-live changed |
| Go-live late | not live, target ≤ now−24 h | `overdue_notified_at` | Target go-live changed |
| POC reminder | outcome not Success/Dropped, review in (now, now+3 d] | `reminder_sent_at` | Extended (new review date) |
| POC overdue | outcome not Success/Dropped, review ≤ now−24 h | `overdue_notified_at` | Extended |
| Reminder event | `status = Scheduled`, `next_run_at ≤ now` | status / `next_run_at` | Recurrence moves `next_run_at` |

Note the in-process guards (`processingDue`, `lastRun`) are per Node process; running two app processes
against one database would still be safe for the claimed alerts but could double-send reminder events.

## Every email the system sends

"Managers" = active users with role slug `super_admin` or `service_manager`. "Customer" = the customer's
contact email. Every email is logged in `email_alert_logs`; those tied to a record are also in its Activity
History.

### Triggered by people

| When | To | Subject (pattern) | Source |
|---|---|---|---|
| CM ticket logged | Engineer | `CM-… has been logged and assigned to you` | `createCorrective` |
| CM priority changed | Engineer | `CM-… - Priority Changed` | `updateCorrective` |
| CM engineer changed | New engineer | `CM-… is assigned to you` | `updateCorrective` |
| CM resolved | Engineer | `CM-… has been resolved` | `resolveCorrective` |
| CM resolved, *notify customer* | Customer (+ PDF when from the CM report) | `Your incident CM-… has been resolved` | `resolveCorrective` |
| CM report re-confirmed, *notify customer* | Customer + PDF | `Updated Corrective Maintenance report for CM-…` | `confirmCmReport` |
| CM reopened | Engineer | `CM-… has been reopened` | `reopenCorrective` |
| PM visits planned (record created / PM amount raised) | Engineer (one email) | `PMR-… preventive visits planned for <service>` | `planVisits` |
| PM visit rescheduled | Engineer | `PM-… rescheduled to <date>` | `updatePreventive` |
| PM engineer changed | New engineer | `PM-… preventive visit assigned to you — <date>` | `updatePreventive` |
| PM completed, *notify customer* | Customer | `Preventive maintenance report PM-… — <title>` | `completePreventive` |
| Implementation created / lead changed | Lead | `IMP-… implementation assigned to you` | `createImplementation`, `updateImplementation` |
| Blocker raised or changed | Lead + managers | `BLOCKER: IMP-… <title>` | `announceBlocker` |
| Go-Live | Lead + managers | `IMP-… went live — <title>` | `goLiveImplementation` |
| Go-Live, *notify customer* | Customer | `<title> is now live (IMP-…)` | `goLiveImplementation` |
| POC created / lead changed | Lead | `POC-… POC assigned to you` | `createPoc`, `updatePoc` |
| POC decided | Lead + managers | `POC decision: …` | `decidePoc` |
| POC decided, *notify customer* | Customer | `POC POC-… — approved / extended / concluded` | `decidePoc` |
| Report digest | Chosen recipients | `[VirtusMS Report] Service Operations Summary` (or custom) | `emailReportDigest` |
| Send test alert | Chosen address or self | `[VirtusMS Test Alert] SMTP & Reminder Pipeline Verification` | `sendTestAlert` |
| Event *Send Now* | Event recipients | Event subject | `dispatchEventNow` |

### Sent by the scheduler

| When | To | Subject (pattern) |
|---|---|---|
| Critical ticket open past the escalation minutes | Managers + engineer | `ESCALATION: CM-… Critical incident open for <duration>` |
| Ticket past its SLA target | Engineer + managers | `SLA BREACHED: CM-… <title>` |
| Current PM visit within 24 h | Engineer | `Reminder: PM-… preventive visit <date>` |
| Current PM visit a day overdue | Engineer + managers | `OVERDUE: PM-… <title>` |
| Go-live within 7 days | Lead | `Reminder: IMP-… go-live <date>` |
| Go-live day passed | Lead + managers | `LATE: IMP-… missed its target go-live` |
| POC review within 3 days | Lead | `Reminder: POC-… review <date>` |
| POC review day passed undecided | Lead + managers | `OVERDUE: POC-… POC review not decided` |
| Reminder event due | Event recipients | Event subject |

All dates in email bodies are WIB (`formatForEmail`).
