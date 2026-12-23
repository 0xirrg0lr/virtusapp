// Request-body schemas shared by the UI (types) and the API (validation).
import { z } from "zod";
import {
  AVAILABILITIES,
  CM_CATEGORY_NAMES,
  CM_SOURCES,
  COMMENT_ENTITY_TYPES,
  CORRECTIVE_STAGES,
  CUSTOMER_STATUSES,
  CUSTOMER_TIERS,
  EVENT_MODULES,
  EVENT_RECURRENCES,
  EVENT_STATUSES,
  EVENT_TYPES,
  IMPLEMENTATION_STAGES,
  IMPLEMENTATION_TYPES,
  MAINTENANCE_MAX_SLOTS,
  PARTNER_STATUSES,
  PARTNER_TIERS,
  PARTNER_TYPES,
  PIPELINE_STAGES,
  PM_CATEGORY_NAMES,
  PM_FREQUENCIES,
  POC_DECISIONS,
  POC_OUTCOMES,
  POC_STAGES,
  PREVENTIVE_STAGES,
  PRODUCT_STATUSES,
  RECOG_STATUSES,
  SERVICE_TYPES,
  SOLUTION_STATUSES,
  SEVERITIES,
  SLA_TIERS,
  CM_OPTIONS,
  SESSION_TIMEOUT_OPTIONS,
  MAX_LOGO_CHARS,
  MAX_AVATAR_CHARS,
  JOB_TITLE_TIERS,
  LICENSE_MAX_QTY,
  LICENSE_TYPES,
} from "./constants";

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
});

// A Corrective ticket always lives in a tab of a Corrective record (created from a Service Number):
// customer, service and product come from that service, so they are not inputs.
const correctiveTicketSchema = z.object({
  title: z.string().min(2).max(180),
  description: z.string().min(2),
  severity: z.enum(SEVERITIES).default("High"),
  status: z.enum(CORRECTIVE_STAGES).default("Reported"),
  rootCause: z.string().optional().nullable(),
  resolutionDetail: z.string().optional().nullable(),
  category: z.enum(CM_CATEGORY_NAMES as [string, ...string[]]).default("Other"),
  subcategory: z.string().trim().min(1).max(80).default("General"),
  source: z.enum(CM_SOURCES).default("Portal"),
  dueDate: z.string().optional().nullable(),
  partnerId: z.number().int().positive().optional().nullable(),
  assigneeId: z.number().int().positive().optional().nullable(),
});

/**
 * Log the ticket of tab `sequence` (Corrective 1, 2, ...) on a Corrective record. One problem can use
 * several of the service's CM tickets (`ticketsUsed`): it then fills that many tabs from `sequence`.
 */
export const correctiveCreateSchema = correctiveTicketSchema.extend({
  recordId: z.number().int().positive(),
  sequence: z.number().int().positive(),
  ticketsUsed: z.number().int().min(1, "A problem uses at least 1 ticket").max(MAINTENANCE_MAX_SLOTS).default(1),
  ticketsReason: z
    .string()
    .trim()
    .min(5, "Explain why this problem uses that many tickets (at least 5 characters)")
    .max(2000),
});
export const correctiveUpdateSchema = correctiveTicketSchema.partial();

/** Update Ticket: change how many CM tickets a logged problem uses, with the reason. */
export const correctiveTicketsSchema = z.object({
  ticketsUsed: z.number().int().min(1, "A problem uses at least 1 ticket").max(MAINTENANCE_MAX_SLOTS),
  ticketsReason: z
    .string()
    .trim()
    .min(5, "Explain why this problem uses that many tickets (at least 5 characters)")
    .max(2000),
});

/** Shape of a Preventive visit; visits are created from the Service Number's PM amount, never by hand. */
export const preventiveCreateSchema = z.object({
  title: z.string().min(2).max(180),
  description: z.string().min(2),
  frequency: z.enum(PM_FREQUENCIES).default("Quarterly"),
  status: z.enum(PREVENTIVE_STAGES).default("Scheduled"),
  scheduledDate: z.string(),
  category: z.enum(PM_CATEGORY_NAMES as [string, ...string[]]).default("Other"),
  subcategory: z.string().trim().min(1).max(80).default("General"),
  completionNotes: z.string().max(5000).optional().nullable(),
  checklist: z
    .array(z.object({ id: z.string(), label: z.string(), done: z.boolean() }))
    .default([]),
  customerId: z.number().int().positive().optional().nullable(),
  serviceNumberId: z.number().int().positive().optional().nullable(),
  productId: z.number().int().positive().optional().nullable(),
  assigneeId: z.number().int().positive().optional().nullable(),
});

/** What can be edited on a Preventive visit (customer / service / product follow its Service Number). */
export const preventiveUpdateSchema = preventiveCreateSchema
  .pick({ title: true, description: true, frequency: true, status: true, scheduledDate: true, category: true, subcategory: true, completionNotes: true, checklist: true, assigneeId: true })
  .partial();

export const implementationCreateSchema = z.object({
  title: z.string().min(2).max(180),
  description: z.string().min(2),
  status: z.enum(IMPLEMENTATION_STAGES).default("Kickoff"),
  projectType: z.enum(IMPLEMENTATION_TYPES).default("Other"),
  progressPct: z.number().int().min(0).max(100).default(20),
  targetGoLive: z.string().optional().nullable(),
  blockers: z.string().optional().nullable(),
  milestones: z
    .array(z.object({ id: z.string(), title: z.string(), completed: z.boolean() }))
    .default([]),
  customerId: z.number().int().positive().optional().nullable(),
  partnerId: z.number().int().positive().optional().nullable(),
  serviceNumberId: z.number().int().positive().optional().nullable(),
  productId: z.number().int().positive().optional().nullable(),
  leadUserId: z.number().int().positive().optional().nullable(),
});

export const pocCreateSchema = z.object({
  title: z.string().min(2).max(180),
  description: z.string().min(2),
  status: z.enum(POC_STAGES).default("Scoping"),
  outcome: z.enum(POC_OUTCOMES).default("Pending"),
  successCriteria: z.string().min(2),
  evaluationScore: z.number().int().min(0).max(100).default(0),
  startDate: z.string().optional().nullable(),
  targetReviewDate: z.string().optional().nullable(),
  customerId: z.number().int().positive().optional().nullable(),
  partnerId: z.number().int().positive().optional().nullable(),
  productId: z.number().int().positive().optional().nullable(),
  leadUserId: z.number().int().positive().optional().nullable(),
});

export const pipelineCreateSchema = z.object({
  title: z.string().min(2).max(180),
  description: z.string().min(2),
  stage: z.enum(PIPELINE_STAGES).default("Contacted"),
  dealValueIdr: z.number().int().min(0).default(0),
  probabilityPct: z.number().int().min(0).max(100).default(30),
  expectedCloseDate: z.string().optional().nullable(),
  customerId: z.number().int().positive().optional().nullable(),
  partnerId: z.number().int().positive().optional().nullable(),
  productId: z.number().int().positive().optional().nullable(),
  ownerId: z.number().int().positive().optional().nullable(),
});

/** A customer's logo: a PNG or JPEG picture as a data URL (what reports can print). */
export const logoSchema = z
  .string({ required_error: "Upload the customer's logo first", invalid_type_error: "Upload the customer's logo first" })
  .min(1, "Upload the customer's logo first")
  .max(MAX_LOGO_CHARS, "The logo picture is too large: use a smaller one (under 1 MB)")
  .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/, "The logo must be a PNG or JPEG picture");

/** Optional logo (e.g. Product logo) — PNG or JPEG data URL, or null to clear. */
export const optionalLogoSchema = z
  .string()
  .max(MAX_LOGO_CHARS, "The logo picture is too large: use a smaller one (under 1 MB)")
  .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/, "The logo must be a PNG or JPEG picture")
  .nullable()
  .optional();

/** Optional user profile picture — PNG or JPEG data URL, or null to clear. */
export const avatarSchema = z
  .string()
  .max(MAX_AVATAR_CHARS, "The profile picture is too large: choose a smaller image")
  .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/, "Profile picture must be a PNG or JPEG image")
  .nullable()
  .optional();

export const customerCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  industry: z.string().min(2).max(100),
  tier: z.enum(CUSTOMER_TIERS).default("Enterprise"),
  status: z.enum(CUSTOMER_STATUSES).default("Active"),
  /** Optional on create (contacts are managed on the Contact tab; if given on create, added as the primary contact). */
  contactName: z.string().trim().max(120).optional().nullable(),
  contactEmail: z.string().trim().email().optional().nullable().or(z.literal("")),
  contactPhone: z.string().trim().max(50).optional().nullable(),
  address: z.string().trim().max(1000).optional().nullable(),
  /** Required for a new customer; when editing it can be replaced but not removed. */
  logo: logoSchema,
});

export const customerContactSchema = z.object({
  name: z.string().trim().min(2, "Enter the contact name").max(120),
  email: z.string().trim().email("Enter a valid email address").max(160),
  phone: z.string().trim().max(50).optional().nullable(),
  address: z.string().trim().max(1000).optional().nullable(),
  isPrimary: z.boolean().default(false),
});

export const partnerCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  partnerType: z.enum(PARTNER_TYPES).default("Vendor / Principal"),
  tier: z.enum(PARTNER_TIERS).default("Gold"),
  specialization: z.string().min(2),
  /** Optional on create (contacts are managed on the Contact tab; if given on create, added as the primary contact). */
  contactName: z.string().trim().max(120).optional().nullable(),
  contactEmail: z.string().trim().email().optional().nullable().or(z.literal("")),
  contactPhone: z.string().trim().max(50).optional().nullable(),
  escalationEmail: z.string().trim().email().optional().nullable().or(z.literal("")),
  address: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(PARTNER_STATUSES).default("Active"),
});

export const partnerContactSchema = z.object({
  name: z.string().trim().min(2, "Enter the contact name").max(120),
  email: z.string().trim().email("Enter a valid email address").max(160),
  escalationEmail: z.string().trim().email("Enter a valid escalation email").max(160).optional().nullable().or(z.literal("")),
  phone: z.string().trim().max(50).optional().nullable(),
  isPrimary: z.boolean().default(false),
});

const contractDate = z
  .string()
  .refine((v) => v.trim() !== "" && !Number.isNaN(new Date(v).getTime()), "Enter a valid date");

// Status is not an input: the server sets it from the End Date (Active → Expiring Soon → Expired).
export const serviceCreateSchema = z.object({
  serviceNumber: z.string().trim().min(3).max(64),
  pid: z.string().trim().max(64).optional().nullable(),
  title: z.string().trim().min(2).max(160),
  // "Maintenance" is stored as Preventive and/or Corrective, so a type is always one of the three.
  serviceTypes: z
    .array(z.enum(SERVICE_TYPES))
    .min(1, "Choose a service type: Installation, Maintenance (Preventive and/or Corrective), or both"),
  slaTier: z.enum(SLA_TIERS).default("24x7 Platinum"),
  // Unlimited: no CM amount (cmCount is ignored and stored as 0).
  cmOption: z.enum(CM_OPTIONS).default("Standard"),
  // Price breakdown; the total "Price Service" is computed by the server. A part only counts while its
  // type is ticked; the amounts set how many Preventive / Corrective tabs the service's records get.
  installPriceIdr: z.number().int().min(0).default(0),
  pmPriceIdr: z.number().int().min(0).default(0),
  pmCount: z.number().int().min(0).max(MAINTENANCE_MAX_SLOTS).default(0),
  cmPriceIdr: z.number().int().min(0).default(0),
  cmCount: z.number().int().min(0).max(MAINTENANCE_MAX_SLOTS).default(0),
  startDate: contractDate,
  endDate: contractDate,
  customerId: z.number().int().positive(),
  partnerId: z.number().int().positive().optional().nullable(),
  productId: z.number().int().positive().optional().nullable(),
  picUserId: z.number().int().positive().optional().nullable(),
  solutionId: z.number().int().positive().optional().nullable(),
  solutionCategoryId: z.number().int().positive().optional().nullable(),
  // License of the product: Qty, type and price (the price counts toward the product's Products target).
  licenseQty: z.number().int().min(0).max(LICENSE_MAX_QTY, `License Qty can be at most ${LICENSE_MAX_QTY.toLocaleString("en-US")}`).default(0),
  licenseType: z.enum(LICENSE_TYPES).optional().nullable(),
  licensePriceIdr: z.number().int().min(0).default(0),
  // Revenue recognition, set by hand; Recog needs its date.
  recogStatus: z.enum(RECOG_STATUSES).default("Not Recog"),
  recogDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

/** Products & Solutions → Products: name, logo, description, status. */
export const productCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).default(""),
  status: z.enum(PRODUCT_STATUSES).default("Active"),
  logo: optionalLogoSchema,
});

/** Products & Solutions → Solutions: optional parent product, name, description, status. */
export const solutionCreateSchema = z.object({
  productId: z.number().int().positive().optional().nullable(),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).default(""),
  status: z.enum(SOLUTION_STATUSES).default("Active"),
});

export const solutionCategorySchema = z.object({
  name: z.string().trim().min(1, "Enter the category name").max(120),
});

/** Target of the year for a product, in Rupiah. */
export const productTargetSchema = z
  .object({
    productId: z.number().int().positive(),
    year: z.number().int().min(2000).max(2100),
    startDate: contractDate,
    endDate: contractDate,
    targetProductsIdr: z.number().int().min(0).default(0),
    recognizedProductsIdr: z.number().int().min(0).default(0),
    targetServicesIdr: z.number().int().min(0).default(0),
  })
  .refine((t) => new Date(t.endDate).getTime() >= new Date(t.startDate).getTime(), {
    message: "End date must be on or after the start date",
    path: ["endDate"],
  });

export const jobTitleSchema = z.object({
  name: z.string().trim().min(2, "Enter the job title").max(120),
  hierarchyTier: z.enum(JOB_TITLE_TIERS).default("Member"),
});

export const teamSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(2000).default(""),
  bodUserId: z.number().int().positive().optional().nullable(),
  gmUserId: z.number().int().positive().optional().nullable(),
  agmUserId: z.number().int().positive().optional().nullable(),
  managerUserId: z.number().int().positive().optional().nullable(),
  leaderUserId: z.number().int().positive().optional().nullable(),
  /** Regular members belonging to this team (`users.team_id`). */
  memberIds: z.array(z.number().int().positive()).max(500).optional(),
});

export const eventCreateSchema = z.object({
  title: z.string().min(2).max(180),
  description: z.string().min(2),
  eventType: z.enum(EVENT_TYPES)
    .default("PM Reminder"),
  linkedModule: z.enum(EVENT_MODULES)
    .default("general"),
  linkedRefCode: z.string().optional().nullable(),
  scheduledAt: z.string(),
  recurrence: z.enum(EVENT_RECURRENCES).default("Once"),
  reminderMinutesBefore: z.number().int().min(0).default(60),
  recipientEmails: z.array(z.string().email()).min(1),
  emailSubject: z.string().min(2).max(200),
  emailBody: z.string().min(2),
  status: z.enum(EVENT_STATUSES).default("Scheduled"),
});

export const userCreateSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(6),
  jobTitle: z.string().trim().min(2).max(120),
  department: z.string().trim().min(2).max(120).optional(),
  phone: z.string().optional().nullable(),
  avatarColor: z.string().default("#18181A"),
  avatar: avatarSchema,
  availability: z.enum(AVAILABILITIES).default("Online"),
  isActive: z.boolean().default(true),
  roleId: z.number().int().positive(),
  teamId: z.number().int().positive().optional().nullable(),
  /** Product Assigned (replaces the user's list). */
  productIds: z.array(z.number().int().positive()).max(500).optional(),
});

export const roleCreateSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().default(""),
  permissions: z.array(z.string()).default([]),
});

export const userUpdateSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  jobTitle: z.string().trim().min(2).max(120).optional(),
  department: z.string().trim().min(2).max(120).optional(),
  phone: z.string().optional().nullable(),
  avatar: avatarSchema,
  availability: z.enum(AVAILABILITIES).optional(),
  isActive: z.boolean().optional(),
  roleId: z.number().int().positive().optional(),
  teamId: z.number().int().positive().optional().nullable(),
  productIds: z.array(z.number().int().positive()).max(500).optional(),
  password: z.string().min(6).optional(),
});

export const commentCreateSchema = z.object({
  entityType: z.enum(COMMENT_ENTITY_TYPES),
  entityId: z.number().int().positive(),
  body: z.string().min(1).max(2000),
});

export const commentUpdateSchema = z.object({
  body: z.string().trim().min(1, "Comment can't be empty").max(2000),
});

export const settingsUpdateSchema = z.object({
  smtp: z
    .object({
      host: z.string(),
      port: z.number().int().min(1).max(65535),
      secure: z.boolean(),
      user: z.string(),
      pass: z.string().optional(),
      from: z.string(),
      defaultAlertEmail: z.string().email(),
    })
    .optional(),
  ops: z
    .object({
      companyName: z.string().min(2),
      defaultSlaWarningDays: z.number().int().min(1).max(365),
      autoEscalateCriticalMinutes: z.number().int().min(5).max(1440),
      currencySymbol: z.string().min(1).max(4),
    })
    .optional(),
  session: z
    .object({
      idleTimeoutMinutes: z
        .number()
        .int()
        .refine((m) => (SESSION_TIMEOUT_OPTIONS as readonly number[]).includes(m), "Choose one of the session timeout options"),
    })
    .optional(),
});

export const reportEmailSchema = z.object({
  recipients: z.array(z.string().email()).min(1),
  subject: z.string().min(2).max(200).optional(),
});

export const resolveSchema = z.object({
  resolutionDetail: z.string().trim().min(5, "Describe the resolution (at least 5 characters)").max(5000),
  notifyCustomer: z.boolean().default(false),
});

export const closeSchema = z.object({
  note: z.string().trim().max(2000).default(""),
});

export const reopenSchema = z.object({
  reason: z.string().trim().min(5, "Give a reason for reopening (at least 5 characters)").max(2000),
});

export const pmCompleteSchema = z.object({
  completionNotes: z.string().trim().min(5, "Describe what was done (at least 5 characters)").max(5000),
  scheduleNext: z.boolean().default(true),
  nextScheduledDate: z.string().optional().nullable(),
  notifyCustomer: z.boolean().default(false),
});

export const goLiveSchema = z.object({
  handoverNotes: z.string().trim().min(5, "Describe the handover (at least 5 characters)").max(5000),
  notifyCustomer: z.boolean().default(false),
});

export const pocDecideSchema = z
  .object({
    outcome: z.enum(POC_DECISIONS),
    evaluationScore: z.number().int().min(0).max(100),
    decisionNotes: z.string().trim().min(5, "Explain the decision (at least 5 characters)").max(5000),
    newReviewDate: z.string().optional().nullable(),
    notifyCustomer: z.boolean().default(false),
    createDeal: z.boolean().default(false),
    dealValueIdr: z.number().int().min(0).default(0),
  })
  .refine((d) => d.outcome !== "Extended" || Boolean(d.newReviewDate), {
    message: "A new review date is required to extend the POC",
    path: ["newReviewDate"],
  });

// Profile (self-service)
export const profileUpdateSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(60).optional(),
  lastName: z.string().trim().max(60).optional(),
  avatar: avatarSchema,
});
export const profileNameSchema = profileUpdateSchema;

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(8, "New password must be at least 8 characters").max(200),
});

export type CorrectiveInput = z.input<typeof correctiveCreateSchema>;
export type PreventiveInput = z.input<typeof preventiveCreateSchema>;
export type ImplementationInput = z.input<typeof implementationCreateSchema>;
export type PocInput = z.input<typeof pocCreateSchema>;
export type PipelineInput = z.input<typeof pipelineCreateSchema>;
export type CustomerInput = z.input<typeof customerCreateSchema>;
export type PartnerInput = z.input<typeof partnerCreateSchema>;
export type ServiceInput = z.input<typeof serviceCreateSchema>;
export type ProductInput = z.input<typeof productCreateSchema>;
export type EventInput = z.input<typeof eventCreateSchema>;
export type UserInput = z.input<typeof userCreateSchema>;
export type RoleInput = z.input<typeof roleCreateSchema>;
