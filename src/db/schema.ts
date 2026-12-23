import {
  type AnyPgColumn,
  bigint,
  customType,
  index,
  pgTable,
  serial,
  uniqueIndex,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
} from "drizzle-orm/pg-core";
import type { ServiceType } from "../shared/constants";
import type { CmReportData } from "../shared/cmReport";

/** Raw file bytes (the generated CM report PDFs). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/** Rupiah amounts can exceed 2.1 billion, so money columns are bigint (JS number, exact up to 9e15). */
const rupiah = (name: string) => bigint(name, { mode: "number" }).notNull().default(0);

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
}

export interface MilestoneItem {
  id: string;
  title: string;
  completed: boolean;
}

export const roles = pgTable("roles", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 80 }).notNull().unique(),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  description: text("description").notNull().default(""),
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
  isSystem: boolean("is_system").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  email: varchar("email", { length: 160 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  jobTitle: varchar("job_title", { length: 120 }).notNull(),
  /** Synced with jobTitle so Department & Group follow the user's Job Title. */
  department: varchar("department", { length: 120 }).notNull().default("System Engineer"),
  phone: varchar("phone", { length: 50 }),
  avatarColor: varchar("avatar_color", { length: 24 }).notNull().default("#18181A"),
  /** User profile picture (square PNG / JPEG data URL), served via GET /api/users/:id/avatar. */
  avatar: text("avatar"),
  availability: varchar("availability", { length: 24 }).notNull().default("Online"),
  isActive: boolean("is_active").notNull().default(true),
  roleId: integer("role_id")
    .notNull()
    .references(() => roles.id),
  /** Team Assigned (Team page → Teams). */
  teamId: integer("team_id").references((): AnyPgColumn => teams.id, { onDelete: "set null" }),
  lastLoginAt: timestamp("last_login_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Master list of Job Titles and their hierarchy tier (BOD → GM → AGM → Manager → Leader → Member). */
export const jobTitles = pgTable("job_titles", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  /** BOD | GM | AGM | Manager | Leader | Member */
  hierarchyTier: varchar("hierarchy_tier", { length: 32 }).notNull().default("Member"),
  /** Sort order: 1 = BOD … 6 = Member. */
  rank: integer("rank").notNull().default(6),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: serial("id").primaryKey(),
  tokenHash: varchar("token_hash", { length: 128 }).notNull().unique(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  /** Last activity in the browser (sign-in, or the app's keep-alive while the user is active). */
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 40 }).notNull().unique(),
  name: varchar("name", { length: 160 }).notNull(),
  industry: varchar("industry", { length: 100 }).notNull(),
  tier: varchar("tier", { length: 40 }).notNull().default("Enterprise"),
  status: varchar("status", { length: 40 }).notNull().default("Active"),
  /** Kept in step with the customer's primary contact in customer_contacts (used by emails & CM reports). */
  contactName: varchar("contact_name", { length: 120 }).notNull().default(""),
  contactEmail: varchar("contact_email", { length: 160 }).notNull().default(""),
  contactPhone: varchar("contact_phone", { length: 50 }),
  address: text("address"),
  /**
   * The customer's logo as a PNG / JPEG data URL. Required for a new customer; reports (the CM
   * report's customer logo slot) are filled from it. Null on customers added before logos existed.
   */
  logo: text("logo"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Contacts recorded under a Customer (Customers & Partners → Customer → Contact tab). */
export const customerContacts = pgTable("customer_contacts", {
  id: serial("id").primaryKey(),
  customerId: integer("customer_id")
    .notNull()
    .references(() => customers.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  email: varchar("email", { length: 160 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  address: text("address"),
  isPrimary: boolean("is_primary").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const businessPartners = pgTable("business_partners", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 40 }).notNull().unique(),
  name: varchar("name", { length: 160 }).notNull(),
  partnerType: varchar("partner_type", { length: 60 }).notNull(),
  tier: varchar("tier", { length: 40 }).notNull().default("Gold"),
  specialization: text("specialization").notNull(),
  /** Kept in step with the partner's primary contact in partner_contacts. */
  contactName: varchar("contact_name", { length: 120 }).notNull().default(""),
  contactEmail: varchar("contact_email", { length: 160 }).notNull().default(""),
  contactPhone: varchar("contact_phone", { length: 50 }),
  escalationEmail: varchar("escalation_email", { length: 160 }),
  address: text("address"),
  status: varchar("status", { length: 32 }).notNull().default("Active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Contacts recorded under a Business Partner (Customers & Partners → Business Partner → Contact tab). */
export const partnerContacts = pgTable("partner_contacts", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id")
    .notNull()
    .references(() => businessPartners.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  email: varchar("email", { length: 160 }).notNull(),
  escalationEmail: varchar("escalation_email", { length: 160 }),
  phone: varchar("phone", { length: 50 }),
  isPrimary: boolean("is_primary").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Teams structured by Job Title hierarchy: BOD → GM → AGM → Manager → Leader → Members (`users.team_id`). */
export const teams = pgTable("teams", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 100 }).notNull().unique(),
  description: text("description").notNull().default(""),
  bodUserId: integer("bod_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  gmUserId: integer("gm_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  agmUserId: integer("agm_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  managerUserId: integer("manager_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  leaderUserId: integer("leader_user_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Products (Products & Solutions → Products): master list with name, logo, description and status. */
export const products = pgTable("products", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 160 }).notNull().unique(),
  description: text("description").notNull().default(""),
  /** Fixed 600 × 240 PNG / JPEG data URL, served via GET /api/products/:id/logo. */
  logo: text("logo"),
  /** Active | Not Active */
  status: varchar("status", { length: 32 }).notNull().default("Active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Solutions (Products & Solutions → Solutions), optionally under a parent Product, each with its categories. */
export const solutions = pgTable("solutions", {
  id: serial("id").primaryKey(),
  productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
  name: varchar("name", { length: 160 }).notNull().unique(),
  description: text("description").notNull().default(""),
  /** Active | EOL (End of Life) | EOS (End of Support) */
  status: varchar("status", { length: 16 }).notNull().default("Active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const solutionCategories = pgTable(
  "solution_categories",
  {
    id: serial("id").primaryKey(),
    solutionId: integer("solution_id")
      .notNull()
      .references(() => solutions.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("solution_categories_solution_name_idx").on(t.solutionId, t.name)]
);

/**
 * Target of the year for a product (Products & Solutions → Targets): Rupiah for Products (the License price)
 * and Services (Installation + Maintenance), reached by Recog Service Numbers of that product within the period.
 */
export const productTargets = pgTable(
  "product_targets",
  {
    id: serial("id").primaryKey(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date").notNull(),
    targetProductsIdr: rupiah("target_products_idr"),
    /** Manual "Recognize - Product" Rupiah achievement; added to Recog Service Numbers' License prices. */
    recognizedProductsIdr: bigint("recognized_products_idr", { mode: "number" }).default(0),
    targetServicesIdr: rupiah("target_services_idr"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_targets_product_year_idx").on(t.productId, t.year)]
);

/** Product Assigned: the products a user is responsible for (their Dashboard targets). */
export const userProducts = pgTable(
  "user_products",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("user_products_user_product_idx").on(t.userId, t.productId)]
);

export const serviceNumbers = pgTable("service_numbers", {
  id: serial("id").primaryKey(),
  serviceNumber: varchar("service_number", { length: 64 }).notNull().unique(),
  /** Project ID the service belongs to (free text). */
  pid: varchar("pid", { length: 64 }),
  /** Shown as "Service Name". */
  title: varchar("title", { length: 160 }).notNull(),
  /**
   * Installation / Preventive / Corrective (see SERVICE_TYPES). Nullable on purpose: Recycle Bin copies
   * made before this column existed restore without it, and null reads as "no type chosen yet".
   */
  serviceTypes: jsonb("service_types").$type<ServiceType[]>().default([]),
  slaTier: varchar("sla_tier", { length: 60 }).notNull().default("24x7 Platinum"),
  /** Standard | Managed Service | Unlimited (no CM amount: as many Corrective tickets as needed). */
  cmOption: varchar("cm_option", { length: 32 }).notNull().default("Standard"),
  /** Kept in step with endDate (Active → Expiring Soon → Expired), never typed in. */
  status: varchar("status", { length: 40 }).notNull().default("Active"),
  /**
   * Total "Price Service", always computed by the server = License + Installation + Maintenance (PM + CM);
   * Installation, PM and CM count only while their type is ticked. The column keeps its old name so
   * existing data stays valid.
   */
  priceIdr: rupiah("monthly_fee_idr"),
  // Price breakdown. Nullable (read as 0) so Recycle Bin copies made before these columns existed still restore.
  installPriceIdr: bigint("install_price_idr", { mode: "number" }).default(0),
  pmPriceIdr: bigint("pm_price_idr", { mode: "number" }).default(0),
  /** Number of PM visits = Preventive tabs on the service's Preventive record. */
  pmCount: integer("pm_count").default(0),
  cmPriceIdr: bigint("cm_price_idr", { mode: "number" }).default(0),
  /** Number of CM tickets = Corrective tabs on the service's Corrective record. */
  cmCount: integer("cm_count").default(0),
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date").notNull(),
  customerId: integer("customer_id")
    .notNull()
    .references(() => customers.id, { onDelete: "cascade" }),
  partnerId: integer("partner_id").references(() => businessPartners.id, { onDelete: "set null" }),
  productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
  solutionId: integer("solution_id").references(() => solutions.id, { onDelete: "set null" }),
  solutionCategoryId: integer("solution_category_id").references(() => solutionCategories.id, { onDelete: "set null" }),
  /**
   * License of the product the service delivers: how many (Qty), which kind (LICENSE_TYPES) and its price.
   * The License price counts toward the product's Products target; Installation + Maintenance count toward
   * Services. Nullable (read as 0 / none) so Recycle Bin copies made before these columns existed restore.
   */
  licenseQty: integer("license_qty").default(0),
  licenseType: varchar("license_type", { length: 24 }),
  licensePriceIdr: bigint("license_price_idr", { mode: "number" }).default(0),
  picUserId: integer("pic_user_id").references(() => users.id, { onDelete: "set null" }),
  /** Revenue recognition, set by hand: Recog (from recogDate) or Not Recog. */
  recogStatus: varchar("recog_status", { length: 16 }).notNull().default("Not Recog"),
  recogDate: timestamp("recog_date"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * A Service Number's Corrective or Preventive record (one of each at most), created from the service.
 * Its tickets / visits hang off it as Corrective 1..N / Preventive 1..N (`record_id` + `sequence`).
 */
export const maintenanceRecords = pgTable(
  "maintenance_records",
  {
    id: serial("id").primaryKey(),
    recordCode: varchar("record_code", { length: 40 }).notNull().unique(),
    /** corrective | preventive */
    kind: varchar("kind", { length: 16 }).notNull(),
    serviceNumberId: integer("service_number_id")
      .notNull()
      .references(() => serviceNumbers.id, { onDelete: "cascade" }),
    /** OnGoing | BAST | PO/Closed (RECORD_STATUSES), never typed in: see maintenanceRecords.ts. */
    status: varchar("status", { length: 16 }).notNull().default("OnGoing"),
    /** Day the status last changed; null on older records means their creation day. */
    statusDate: timestamp("status_date"),
    /** When the BAST button was pressed (kept so the record goes back to BAST if Recog is undone). */
    bastAt: timestamp("bast_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("maintenance_records_service_kind_idx").on(t.serviceNumberId, t.kind)]
);

export const correctiveMaintenances = pgTable("corrective_maintenances", {
  id: serial("id").primaryKey(),
  ticketCode: varchar("ticket_code", { length: 40 }).notNull().unique(),
  title: varchar("title", { length: 180 }).notNull(),
  description: text("description").notNull(),
  severity: varchar("severity", { length: 24 }).notNull().default("High"),
  status: varchar("status", { length: 32 }).notNull().default("Reported"),
  rootCause: text("root_cause"),
  resolutionDetail: text("resolution_detail"),
  category: varchar("category", { length: 60 }).notNull().default("Other"),
  subcategory: varchar("subcategory", { length: 80 }).notNull().default("General"),
  source: varchar("source", { length: 40 }).notNull().default("Portal"),
  closedAt: timestamp("closed_at"),
  reopenCount: integer("reopen_count").notNull().default(0),
  escalatedAt: timestamp("escalated_at"),
  slaBreachNotifiedAt: timestamp("sla_breach_notified_at"),
  reportedAt: timestamp("reported_at").notNull().defaultNow(),
  dueDate: timestamp("due_date"),
  resolvedAt: timestamp("resolved_at"),
  customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
  partnerId: integer("partner_id").references(() => businessPartners.id, { onDelete: "set null" }),
  serviceNumberId: integer("service_number_id").references(() => serviceNumbers.id, {
    onDelete: "set null",
  }),
  productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
  assigneeId: integer("assignee_id").references(() => users.id, { onDelete: "set null" }),
  /** The Corrective record this ticket belongs to, and its tab number (Corrective 1, 2, ...). */
  recordId: integer("record_id").references(() => maintenanceRecords.id, { onDelete: "cascade" }),
  sequence: integer("sequence"),
  /**
   * CM tickets (from the service's CM amount) this problem uses: it fills tabs
   * sequence .. sequence + ticketsUsed - 1. Null on older rows means 1.
   */
  ticketsUsed: integer("tickets_used").default(1),
  /** Why the problem needs that many tickets (asked when it is logged). */
  ticketsReason: text("tickets_reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("corrective_record_sequence_idx").on(t.recordId, t.sequence)]);

/**
 * The CM report of a Corrective ticket: the editor's data (draft while it is being filled in) and,
 * once confirmed, the generated PDF that is downloaded from the record's General Info tab.
 */
export const correctiveReports = pgTable("corrective_reports", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id")
    .notNull()
    .unique()
    .references(() => correctiveMaintenances.id, { onDelete: "cascade" }),
  data: jsonb("data").$type<CmReportData>().notNull(),
  pdf: bytea("pdf"),
  pdfFileName: varchar("pdf_file_name", { length: 200 }),
  pdfPages: integer("pdf_pages"),
  confirmedAt: timestamp("confirmed_at"),
  confirmedById: integer("confirmed_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const preventiveMaintenances = pgTable("preventive_maintenances", {
  id: serial("id").primaryKey(),
  planCode: varchar("plan_code", { length: 40 }).notNull().unique(),
  title: varchar("title", { length: 180 }).notNull(),
  description: text("description").notNull(),
  frequency: varchar("frequency", { length: 32 }).notNull().default("Quarterly"),
  status: varchar("status", { length: 32 }).notNull().default("Scheduled"),
  category: varchar("category", { length: 60 }).notNull().default("Other"),
  subcategory: varchar("subcategory", { length: 80 }).notNull().default("General"),
  completionNotes: text("completion_notes"),
  reminderSentAt: timestamp("reminder_sent_at"),
  overdueNotifiedAt: timestamp("overdue_notified_at"),
  checklist: jsonb("checklist").$type<ChecklistItem[]>().notNull().default([]),
  scheduledDate: timestamp("scheduled_date").notNull(),
  lastCompletedAt: timestamp("last_completed_at"),
  customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
  serviceNumberId: integer("service_number_id").references(() => serviceNumbers.id, {
    onDelete: "set null",
  }),
  productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
  assigneeId: integer("assignee_id").references(() => users.id, { onDelete: "set null" }),
  /** The Preventive record this visit belongs to, and its tab number (Preventive 1, 2, ...). */
  recordId: integer("record_id").references(() => maintenanceRecords.id, { onDelete: "cascade" }),
  sequence: integer("sequence"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("preventive_record_sequence_idx").on(t.recordId, t.sequence)]);

export const implementations = pgTable("implementations", {
  id: serial("id").primaryKey(),
  projectCode: varchar("project_code", { length: 40 }).notNull().unique(),
  title: varchar("title", { length: 180 }).notNull(),
  description: text("description").notNull(),
  status: varchar("status", { length: 32 }).notNull().default("Kickoff"),
  progressPct: integer("progress_pct").notNull().default(15),
  targetGoLive: timestamp("target_go_live"),
  projectType: varchar("project_type", { length: 60 }).notNull().default("Other"),
  goLiveAt: timestamp("go_live_at"),
  handoverNotes: text("handover_notes"),
  reminderSentAt: timestamp("reminder_sent_at"),
  overdueNotifiedAt: timestamp("overdue_notified_at"),
  milestones: jsonb("milestones").$type<MilestoneItem[]>().notNull().default([]),
  blockers: text("blockers"),
  customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
  partnerId: integer("partner_id").references(() => businessPartners.id, { onDelete: "set null" }),
  serviceNumberId: integer("service_number_id").references(() => serviceNumbers.id, {
    onDelete: "set null",
  }),
  productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
  leadUserId: integer("lead_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const pocRecords = pgTable("poc_records", {
  id: serial("id").primaryKey(),
  pocCode: varchar("poc_code", { length: 40 }).notNull().unique(),
  title: varchar("title", { length: 180 }).notNull(),
  description: text("description").notNull(),
  status: varchar("status", { length: 32 }).notNull().default("Scoping"),
  outcome: varchar("outcome", { length: 32 }).notNull().default("Pending"),
  successCriteria: text("success_criteria").notNull(),
  evaluationScore: integer("evaluation_score").notNull().default(0),
  startDate: timestamp("start_date"),
  targetReviewDate: timestamp("target_review_date"),
  decisionNotes: text("decision_notes"),
  decidedAt: timestamp("decided_at"),
  extendedCount: integer("extended_count").notNull().default(0),
  reminderSentAt: timestamp("reminder_sent_at"),
  overdueNotifiedAt: timestamp("overdue_notified_at"),
  customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
  partnerId: integer("partner_id").references(() => businessPartners.id, { onDelete: "set null" }),
  productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
  leadUserId: integer("lead_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const pipelineDeals = pgTable("pipeline_deals", {
  id: serial("id").primaryKey(),
  dealCode: varchar("deal_code", { length: 40 }).notNull().unique(),
  title: varchar("title", { length: 180 }).notNull(),
  description: text("description").notNull(),
  stage: varchar("stage", { length: 32 }).notNull().default("Contacted"),
  dealValueIdr: rupiah("deal_value_idr"),
  probabilityPct: integer("probability_pct").notNull().default(25),
  expectedCloseDate: timestamp("expected_close_date"),
  customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
  partnerId: integer("partner_id").references(() => businessPartners.id, { onDelete: "set null" }),
  productId: integer("product_id").references(() => products.id, { onDelete: "set null" }),
  ownerId: integer("owner_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const events = pgTable("events", {
  id: serial("id").primaryKey(),
  eventCode: varchar("event_code", { length: 40 }).notNull().unique(),
  title: varchar("title", { length: 180 }).notNull(),
  description: text("description").notNull(),
  eventType: varchar("event_type", { length: 48 }).notNull().default("PM Reminder"),
  linkedModule: varchar("linked_module", { length: 40 }).notNull().default("general"),
  linkedRefCode: varchar("linked_ref_code", { length: 40 }),
  scheduledAt: timestamp("scheduled_at").notNull(),
  nextRunAt: timestamp("next_run_at").notNull(),
  recurrence: varchar("recurrence", { length: 24 }).notNull().default("Once"),
  reminderMinutesBefore: integer("reminder_minutes_before").notNull().default(60),
  recipientEmails: jsonb("recipient_emails").$type<string[]>().notNull().default([]),
  emailSubject: varchar("email_subject", { length: 200 }).notNull(),
  emailBody: text("email_body").notNull(),
  status: varchar("status", { length: 24 }).notNull().default("Scheduled"),
  lastSentAt: timestamp("last_sent_at"),
  createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const emailAlertLogs = pgTable("email_alert_logs", {
  id: serial("id").primaryKey(),
  eventId: integer("event_id").references(() => events.id, { onDelete: "set null" }),
  recipientEmails: jsonb("recipient_emails").$type<string[]>().notNull().default([]),
  subject: varchar("subject", { length: 220 }).notNull(),
  bodyPreview: text("body_preview").notNull(),
  deliveryMode: varchar("delivery_mode", { length: 32 }).notNull().default("sandbox_outbox"),
  status: varchar("status", { length: 24 }).notNull().default("Simulated"),
  messageId: varchar("message_id", { length: 180 }),
  errorMessage: text("error_message"),
  sentAt: timestamp("sent_at").notNull().defaultNow(),
});

export const entityComments = pgTable("entity_comments", {
  id: serial("id").primaryKey(),
  entityType: varchar("entity_type", { length: 32 }).notNull(),
  entityId: integer("entity_id").notNull(),
  authorId: integer("author_id").references(() => users.id, { onDelete: "set null" }),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  /** Set when the author edits the comment (shown as "edited"). */
  updatedAt: timestamp("updated_at"),
});

export const appSettings = pgTable("app_settings", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 80 }).notNull().unique(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * Timeline of a record: notes, outgoing emails, status / priority / assignment
 * changes. System entries are kept for audit.
 */
export const activities = pgTable(
  "activities",
  {
    id: serial("id").primaryKey(),
    entityType: varchar("entity_type", { length: 32 }).notNull(),
    entityId: integer("entity_id").notNull(),
    type: varchar("type", { length: 24 }).notNull(), // Email | Note | Update
    category: varchar("category", { length: 48 }).notNull(), // Outgoing Email | Status Change | ...
    subject: varchar("subject", { length: 300 }).notNull(),
    body: text("body").notNull().default(""),
    actorId: integer("actor_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("activities_entity_idx").on(t.entityType, t.entityId)]
);

/**
 * Recycle Bin: a deleted record (plus rows its delete cascaded to) saved as exact JSON
 * copies, so it can be restored with the same id and code. Its Activity History and
 * notes stay in place until the entry is purged.
 */
export const deletedRecords = pgTable(
  "deleted_records",
  {
    id: serial("id").primaryKey(),
    /** Module key, e.g. "corrective", "customer" (see src/server/services/recycleBin.ts). */
    entityType: varchar("entity_type", { length: 32 }).notNull(),
    entityId: integer("entity_id").notNull(),
    code: varchar("code", { length: 80 }).notNull(),
    title: text("title").notNull(),
    /** e.g. "+ 2 service numbers" when the delete cascaded. */
    includes: text("includes"),
    /** { rows: [{ table, row }], relinks: [{ table, column, ids, value }] } */
    payload: jsonb("payload").notNull(),
    deletedById: integer("deleted_by_id").references(() => users.id, { onDelete: "set null" }),
    deletedAt: timestamp("deleted_at").notNull().defaultNow(),
  },
  (t) => [index("deleted_records_entity_idx").on(t.entityType, t.entityId)]
);
