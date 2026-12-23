# Data model

Source of truth: [`src/db/schema.ts`](../src/db/schema.ts). The schema is applied with `drizzle-kit push`
(there are no migration files). Every table has a `serial` `id` primary key; most have `created_at` and
`updated_at` (`timestamp`, UTC, default `now()`).

## Entity relationships

```mermaid
erDiagram
  roles ||--o{ users : "role_id (no action)"
  teams |o--o{ users : "team_id (set null)"
  users ||--o{ sessions : "cascade"
  users ||--o{ user_products : "cascade"
  products ||--o{ user_products : "cascade"
  products ||--o{ product_targets : "cascade"
  solutions ||--o{ solution_categories : "cascade"

  customers ||--o{ service_numbers : "customer_id (cascade)"
  business_partners |o--o{ service_numbers : "partner_id (set null)"
  products |o--o{ service_numbers : "product_id (set null)"
  solutions |o--o{ service_numbers : "solution_id (set null)"
  solution_categories |o--o{ service_numbers : "solution_category_id (set null)"
  users |o--o{ service_numbers : "pic_user_id (set null)"

  service_numbers ||--o{ maintenance_records : "cascade; max one per kind"
  maintenance_records ||--o{ corrective_maintenances : "record_id (cascade)"
  maintenance_records ||--o{ preventive_maintenances : "record_id (cascade)"
  corrective_maintenances ||--o| corrective_reports : "ticket_id (cascade)"

  service_numbers |o--o{ implementations : "set null"
  customers |o--o{ implementations : "set null"
  customers |o--o{ poc_records : "set null"
  customers |o--o{ pipeline_deals : "set null"
  events |o--o{ email_alert_logs : "event_id (set null)"
```

Not drawn: most tables also point at `customers`, `business_partners`, `products` and `users`
(assignee / lead / owner) with `ON DELETE SET NULL`. `activities`, `entity_comments` and `deleted_records`
are polymorphic (`entity_type` + `entity_id`, no foreign key).

## Delete behaviour (why it matters)

Because every business Delete goes through the Recycle Bin, the FK rules decide what a delete *takes with
it*:

| Rule | Effect on delete | Recycle Bin behaviour |
|---|---|---|
| `cascade` | Child rows are deleted too | Children are copied into the same bin entry and restored together |
| `set null` | Child keeps living, link blanked | Recorded as a *relink*; restore sets the link back if it's still empty |
| no action (`users.role_id`) | Delete is refused by Postgres | Services check first and return a friendly 409 |

Examples: deleting a **customer** takes its Service Numbers → their maintenance records → tickets/visits →
CM reports. Deleting a **product** takes its targets and user assignments. Deleting a **solution** takes its
categories; Service Numbers just lose the link.

## Tables

### Identity & access

#### `roles`
| Column | Type | Notes |
|---|---|---|
| `name` | varchar(80) unique | System role names cannot be renamed. |
| `slug` | varchar(80) unique | `super_admin`, `service_manager`, `field_engineer`, `account_lead`, `viewer`; custom roles get `<name>_<4 digits>`. |
| `description` | text | |
| `permissions` | jsonb `string[]` | Permission keys (see [Users, Roles & Sessions](features/users-roles-auth.md)). |
| `is_system` | boolean | The 5 seeded roles; cannot be deleted. |

#### `users`
| Column | Type | Notes |
|---|---|---|
| `name`, `email` (unique, stored lower-case), `job_title`, `department` (synced with `job_title`), `phone` | | `job_title` is chosen from `job_titles` and drives both `department` and the **Groups** tab. |
| `password_hash` | text | `salt:hex(scrypt(password, salt, 64))`. Never selected by list queries. |
| `avatar_color` | varchar(24) | Hex colour for initials fallback avatar. |
| `avatar` | text, nullable | Square 256 × 256 PNG/JPEG profile picture data URL; served via `GET /api/users/:id/avatar`. |
| `availability` | varchar | `Online`, `On Duty`, `Away`, `Offline`. Informational. |
| `is_active` | boolean | Inactive users cannot sign in, and existing sessions stop working. |
| `role_id` | FK roles, **not null, no action** | |
| `team_id` | FK teams, set null | "Team Assigned". |
| `last_login_at` | timestamp | Set on sign-in. |

#### `job_titles`
`name` (unique), `hierarchy_tier` (`BOD`, `GM`, `AGM`, `Manager`, `Leader`, `Member`), `rank` (1–6). Pre-seeded with the 8 standard titles.

#### `sessions`
| Column | Notes |
|---|---|
| `token_hash` (unique) | HMAC-SHA256 of the random cookie token with `SESSION_SECRET`. The raw token is only in the cookie. |
| `user_id` | FK users, cascade. |
| `expires_at` | Hard limit: 7 days after sign-in. |
| `last_seen_at` | Last activity; a session idle longer than the timeout (+2 min grace) is refused. |

#### `teams`
`name` (unique), `description`, plus Job Title hierarchy slot FKs (`bod_user_id`, `gm_user_id`, `agm_user_id`, `manager_user_id`, `leader_user_id` → users, set null). Team members point at it via `users.team_id`.

#### `user_products` — "Product Assigned"
`user_id` → users (cascade), `product_id` → products (cascade); unique `(user_id, product_id)`.

### Catalogue

#### `products`
`name` (unique), `description`, `logo` (nullable fixed 600 × 240 PNG/JPEG data URL, served via `GET /api/products/:id/logo`), `status` (`Active` / `Not Active`).

#### `solutions` / `solution_categories`
`solutions`: `product_id` (FK products, set null — optional parent product), `name` (unique), `description`, `status` (`Active`, `EOL`, `EOS`).
`solution_categories`: `solution_id` (cascade), `name`; unique `(solution_id, name)`.

#### `product_targets`
| Column | Notes |
|---|---|
| `product_id` | FK products, cascade. Unique `(product_id, year)`. |
| `year` | 2000–2100. |
| `start_date`, `end_date` | Period (whole calendar year by default in the UI). |
| `target_products_idr` | Rupiah target reached by `recognized_products_idr` + the **License** price (`license_price_idr`) of Recog services. |
| `recognized_products_idr` | Manual **Recognize – Product** Rupiah achievement entered on the target (nullable, default 0). |
| `target_services_idr` | Rupiah target reached by the **Installation + Maintenance (PM + CM)** price of Recog services. |

### CRM

#### `customers` / `customer_contacts`
`customers`: `code` (`CUST-###`), `name` (unique ignoring case and extra spaces, checked by the service), `industry`, `tier` (`Enterprise`, `Mid-Market`, `SMB`), `status` (`Active`, `Onboarding`, `Prospect`, `Inactive`), `contact_name`, `contact_email`, `contact_phone`, `address` (all automatically synced from the primary contact in `customer_contacts` for emails & CM reports), `logo` (text, PNG / JPEG data URL; required for new customers, fills the customer logo slot of reports).
`customer_contacts`: `customer_id` (FK customers, cascade), `name`, `email`, `phone`, `address`, `is_primary`.

#### `business_partners` / `partner_contacts`
`business_partners`: `code` (`PTR-###`), `name` (unique among partners, same rule), `partner_type` (`Vendor / Principal`, `System Integrator`, `Reseller`, `Subcontractor`), `tier` (`Platinum`, `Gold`, `Silver`, `Authorized`), `specialization`, `contact_name`, `contact_email`, `contact_phone`, `escalation_email` (synced from the primary contact in `partner_contacts`), `address`, `status` (`Active`, `Onboarding`, `Inactive`).
`partner_contacts`: `partner_id` (FK business_partners, cascade), `name`, `email`, `escalation_email`, `phone`, `is_primary`.

### Service Numbers

#### `service_numbers`
| Column | Type | Notes |
|---|---|---|
| `service_number` | varchar(64) unique | Trimmed and upper-cased on save. |
| `pid` | varchar(64) | Project ID, free text. |
| `title` | varchar(160) | Shown as "Service Name". |
| `service_types` | jsonb `ServiceType[]`, nullable | Any of `Installation`, `Preventive`, `Corrective` (canonical order). "Maintenance" is never stored. Null reads as `[]`. |
| `sla_tier` | varchar | `24x7 Platinum`, `8x5 Gold`, `Standard`. Informational. |
| `cm_option` | varchar | `Standard`, `Managed Service`, `Unlimited`. |
| `status` | varchar | `Active` / `Expiring Soon` / `Expired` / `Closed`. **Never typed**: `Closed` when `recog_status = 'Recog'`, otherwise computed from `end_date`. |
| `monthly_fee_idr` (`priceIdr` in code) | bigint | **Total Price Service** = License + Installation + PM + CM (Installation / PM / CM only of ticked types). Column keeps its historical name. |
| `install_price_idr`, `pm_price_idr`, `cm_price_idr` | bigint, nullable | Breakdown. Nullable so old Recycle Bin copies restore. |
| `pm_count`, `cm_count` | int, nullable | PM amount (visits) / CM amount (tickets), 0–60. `cm_count` is 0 for `Unlimited`. |
| `license_type` | varchar(24), nullable | `Perpetual` / `Subscription` / `Trial` / `NFR`; null = no license. |
| `license_qty` | int, nullable (default 0) | License Qty, ≥ 1 with a type, 0 without. |
| `license_price_idr` | bigint, nullable (default 0) | Product / License price → the product's Products target. Nullable so old Recycle Bin copies restore. |
| `start_date`, `end_date` | timestamp | Contract period (UTC midnight). |
| `customer_id` | FK customers, **not null, cascade** | |
| `partner_id`, `product_id`, `solution_id`, `solution_category_id`, `pic_user_id` | FKs, set null | |
| `recog_status` | varchar | `Not Recog` (default) / `Recog`. |
| `recog_date` | timestamp | Required when Recog; cleared when Not Recog. |
| `notes` | text | |

#### `maintenance_records`
One Corrective and/or one Preventive record per Service Number.

| Column | Notes |
|---|---|
| `record_code` | `CMR-YYYY-###` or `PMR-YYYY-###`. |
| `kind` | `corrective` / `preventive`. |
| `service_number_id` | FK, cascade. Unique `(service_number_id, kind)`. |
| `status` | `OnGoing` (default) / `BAST` (BAST button, once) / `PO/Closed` (service is Recog). Never typed. |
| `status_date` | Day the status last changed; null on older rows (read as `created_at`). |
| `bast_at` | When BAST was pressed; kept so undoing Recog returns the record to BAST. |

### Maintenance work

#### `corrective_maintenances` — CM tickets
| Column | Notes |
|---|---|
| `ticket_code` | `CM-YYYY-###`. |
| `title`, `description` | "Corrective Title", "Symptom & Description". |
| `severity` | Priority: `Critical`, `High`, `Medium`, `Low`. |
| `status` | `Reported` → `Diagnosing` → `In Repair` → `Resolved` → `Closed`. |
| `category`, `subcategory` | From `CM_CATEGORIES` (e.g. `Network / Link Down`). |
| `source` | `Phone`, `Email`, `Portal`, `WhatsApp`, `Monitoring Alert`, `Walk-in`. |
| `root_cause`, `resolution_detail` | Resolution detail is required to reach Resolved/Closed. |
| `reported_at`, `due_date` (SLA target), `resolved_at`, `closed_at` | |
| `reopen_count` | Incremented by Reopen. |
| `escalated_at`, `sla_breach_notified_at` | One-shot alert flags. |
| `customer_id`, `partner_id`, `service_number_id`, `product_id` | Copied from the record's Service Number when logged (partner can be overridden: "Escalation Partner"). |
| `assignee_id` | Engineer (defaults to the service PIC). |
| `record_id`, `sequence` | The record and tab (CM *sequence*). Unique `(record_id, sequence)`. |
| `tickets_used` | How many CM tickets the problem uses (fills tabs `sequence … sequence + tickets_used − 1`). Null = 1. |
| `tickets_reason` | Why (required when logging / updating the count). |

#### `corrective_reports` — CM report per ticket
| Column | Notes |
|---|---|
| `ticket_id` | Unique FK, cascade. |
| `data` | jsonb `CmReportData` — `{ version?, updatedAt?, fields, images, tables }` (see [Corrective Maintenance](features/corrective-maintenance.md#cm-report)). Images are data URLs inside the JSON (max ~40 MB of JSON). |
| `pdf` | `bytea`, the generated PDF (null while it's a draft). |
| `pdf_file_name`, `pdf_pages` | e.g. `CM-Report-CM-2026-007.pdf`, 12. |
| `confirmed_at`, `confirmed_by_id` | Last Confirm. `updated_at` later than `confirmed_at` (+1 s) means the draft is *outdated*. |

#### `preventive_maintenances` — PM visits
| Column | Notes |
|---|---|
| `plan_code` | `PM-YYYY-###`. |
| `title`, `description`, `frequency` | Frequency is a label (`Monthly`, `Quarterly`, `Semi-Annual`, `Annual`), derived from the spread of planned visits. |
| `status` | `Scheduled` → `In Progress` → `Verification` → `Completed`. |
| `category`, `subcategory` | From `PM_CATEGORIES` (item type, e.g. `Power & Facility / UPS`). |
| `checklist` | jsonb `[{ id, label, done }]`. |
| `scheduled_date`, `last_completed_at`, `completion_notes` | |
| `reminder_sent_at`, `overdue_notified_at` | One-shot alert flags (reset on reschedule). |
| `customer_id`, `service_number_id`, `product_id`, `assignee_id` | |
| `record_id`, `sequence` | Record and tab (Preventive *sequence*). Unique `(record_id, sequence)`. Null for legacy stand-alone visits. |

### Delivery & sales

#### `implementations`
`project_code` (`IMP-…`), `title`, `description`, `status` (`Kickoff`, `Configuration`, `UAT / Staging`,
`Go-Live`), `progress_pct`, `target_go_live`, `project_type`, `go_live_at`, `handover_notes`,
`reminder_sent_at`, `overdue_notified_at`, `milestones` (jsonb `[{ id, title, completed }]`), `blockers`,
`customer_id`, `partner_id`, `service_number_id`, `product_id`, `lead_user_id`.

#### `poc_records`
`poc_code` (`POC-…`), `title`, `description`, `status` (`Scoping`, `Active Trial`, `Evaluation`,
`Approved`), `outcome` (`Pending`, `Success`, `Extended`, `Dropped`), `success_criteria`,
`evaluation_score` (0–100), `start_date`, `target_review_date`, `decision_notes`, `decided_at`,
`extended_count`, `reminder_sent_at`, `overdue_notified_at`, customer/partner/product, `lead_user_id`.

#### `pipeline_deals`
`deal_code` (`PIP-…`), `title`, `description`, `stage` (`Contacted`, `Negotiation`, `Offer Sent`,
`Deal Closed`), `deal_value_idr`, `probability_pct`, `expected_close_date`, customer/partner/product,
`owner_id`.

### Events & email

#### `events` — scheduled reminders
`event_code` (`EVT-…`), `title`, `description`, `event_type` (`PM Reminder`, `SLA Alert`,
`Contract Renewal`, `POC Review`, `Implementation Milestone`, `Weekly Report`, `Custom Event`),
`linked_module` + `linked_ref_code` (informational link), `scheduled_at`, `next_run_at` (when it fires),
`recurrence` (`Once`, `Daily`, `Weekly`, `Monthly`), `reminder_minutes_before`, `recipient_emails`
(jsonb `string[]`), `email_subject`, `email_body`, `status` (`Scheduled`, `Sent`, `Paused`, `Failed`),
`last_sent_at`, `created_by_id`.

#### `email_alert_logs` — every email attempt
`event_id` (set null), `recipient_emails`, `subject`, `body_preview`, `delivery_mode`
(`smtp` / `sandbox_outbox`), `status` (`Sent`, `Simulated`, `Failed`), `message_id`, `error_message`,
`sent_at`. Written by `sendAlertEmail()` for **every** email the app sends, not only events.

### Audit & housekeeping

#### `activities` — Activity History
| Column | Notes |
|---|---|
| `entity_type`, `entity_id` | `corrective`, `preventive`, `implementation`, `poc`, `pipeline`, `customer`. Indexed. |
| `type` | `Update`, `Email`, `Note` (`Attachment` exists in the type but is unused). |
| `category` | e.g. `Ticket Logged`, `Status Change`, `Resolution`, `Closed`, `Reopened`, `Escalation`, `SLA Breach`, `Outgoing Email`, `CM Report`, `Tickets Used`, `Visit Scheduled`, `Rescheduled`, `Completed`, `Overdue`, `Go-Live`, `Blocker Raised`, `Decision: Success`, `Recycle Bin`, `Note`. |
| `subject` (≤300), `body`, `actor_id` | `actor_id` null = system (scheduler). |

#### `entity_comments` — simple notes thread
`entity_type`, `entity_id`, `author_id`, `body`, `created_at`, `updated_at` (set when edited).

#### `deleted_records` — Recycle Bin
`entity_type` (module key), `entity_id`, `code`, `title`, `includes` (e.g. `+ 2 service numbers`),
`payload` (jsonb `{ rows: [{ table, row }], relinks: [{ table, column, ids, value }] }`),
`deleted_by_id`, `deleted_at`. Purged after 30 days.

#### `app_settings` — key/value settings
| `key` | `value` shape | Used by |
|---|---|---|
| `smtp_config` | `{ host, port, secure, user, pass, from, defaultAlertEmail }` | `getSmtpConfig()`; overrides `SMTP_*` env vars field by field. |
| `ops_preferences` | `{ companyName, defaultSlaWarningDays, autoEscalateCriticalMinutes, currencySymbol }` | Only `autoEscalateCriticalMinutes` is read by business logic (Critical escalation). |
| `session_policy` | `{ idleTimeoutMinutes }` | Idle sign-out (15, 30, 60, 120, 240, 480, 1440; default 60). |

## Applying schema changes safely

- `drizzle-kit push` diffs `schema.ts` against the live database. Additive changes (new nullable columns,
  new tables) apply in place and the old build keeps working.
- New columns on existing tables that Recycle Bin copies may lack should be **nullable or have a default**
  — restore only inserts the columns the copy has.
- Dropping or renaming columns: drizzle-kit asks interactively ("create or rename?", data-loss
  confirmation) and hangs without a TTY. Run explicit SQL for drops first so `push` only adds.
- PostgreSQL 18 needs drizzle-kit ≥ 0.31 (older versions try to drop PG18's named NOT NULL constraints).
- Always `pg_dump -Fc` before a schema change (use the `pg_dump` that matches the server's major version).
