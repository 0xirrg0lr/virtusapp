// API response contracts shared by the UI and the server.
//
// Record shapes are derived from the database row types with `import type`,
// which is erased at build time — no server code reaches the browser bundle.
// Services return `Wire<...>` values (Dates become ISO strings, exactly as JSON
// sends them), so a drift between the API and these types fails to compile.
import type * as db from "@/db/schema";
import type { CmReportData } from "./cmReport";
import type { JobTitleTier, LicenseType, MaintenanceKind, RecordStatus, ServiceStatus, ServiceType } from "./constants";

/** JSON wire form of a value: Date fields become ISO strings. */
export type Wire<T> = T extends Date
  ? string
  : T extends Array<infer U>
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;

type Row<T extends { $inferSelect: unknown }> = Wire<T["$inferSelect"]>;

interface CustomerRef {
  customerName: string | null;
  customerEmail: string | null;
  customerAddress: string | null;
}

interface AssigneeRef {
  assigneeName: string | null;
  assigneeJobTitle: string | null;
  assigneeAvatarColor: string | null;
}

interface Commentable {
  commentCount: number;
}

export type CorrectiveItem = Row<typeof db.correctiveMaintenances> &
  CustomerRef &
  AssigneeRef &
  Commentable & {
    partnerName: string | null;
    productName: string | null;
    serviceCode: string | null;
    /** Its CM report (only filled in on a Corrective record's detail). */
    report?: CmReportMeta | null;
  };

/** State of a ticket's CM report, without the report itself. */
export interface CmReportMeta {
  /** When Confirm last generated the PDF (null = still a draft). */
  confirmedAt: string | null;
  confirmedByName: string | null;
  pdfFileName: string | null;
  pdfPages: number | null;
  updatedAt: string;
  /** The draft was edited after the last PDF was generated. */
  outdated: boolean;
}

/** GET /api/maintenance/corrective/:id/report */
export interface CmReportResponse {
  ticket: {
    id: number;
    ticketCode: string;
    title: string;
    status: string;
    recordId: number;
    recordCode: string;
    sequence: number;
    ticketsUsed: number;
    customerEmail: string | null;
  };
  /** May the user edit and confirm it (permission, and the tab is not locked)? */
  editable: boolean;
  locked: boolean;
  /** Saved report, or null when it has never been opened. */
  data: CmReportData | null;
  meta: CmReportMeta | null;
  /** Values from the ticket to start a new report with. */
  prefill: CmReportPrefill;
}

export interface CmReportPrefill {
  fields: Record<string, string>;
  /** The Virtus logo in the vendor logo slot, and the customer's logo (if it has one) in the customer slot. */
  images: Record<string, string>;
  tables: CmReportData["tables"];
}

export type PreventiveItem = Row<typeof db.preventiveMaintenances> &
  CustomerRef &
  AssigneeRef &
  Commentable & { productName: string | null; serviceCode: string | null };

export type ImplementationItem = Row<typeof db.implementations> &
  CustomerRef &
  AssigneeRef &
  Commentable & { partnerName: string | null; productName: string | null; serviceCode: string | null };

export type PocItem = Row<typeof db.pocRecords> &
  CustomerRef &
  AssigneeRef &
  Commentable & { partnerName: string | null; productName: string | null };

export type PipelineItem = Row<typeof db.pipelineDeals> &
  CustomerRef &
  AssigneeRef &
  Commentable & { partnerName: string | null; productName: string | null };

export type ChecklistItem = PreventiveItem["checklist"][number];
export type MilestoneItem = ImplementationItem["milestones"][number];

export type CustomerRecord = Row<typeof db.customers>;
export type CustomerContactRecord = Row<typeof db.customerContacts>;
export type PartnerRecord = Row<typeof db.businessPartners>;
export type PartnerContactRecord = Row<typeof db.partnerContacts>;
export type ServiceRecord = Row<typeof db.serviceNumbers>;
export type ProductRecord = Row<typeof db.products>;
export type SolutionRecord = Row<typeof db.solutions>;
export type ProductTargetRecord = Row<typeof db.productTargets>;
export type JobTitleRecord = Omit<Row<typeof db.jobTitles>, "hierarchyTier"> & { hierarchyTier: JobTitleTier };
export type TeamRecord = Row<typeof db.teams>;
export type EventRecord = Row<typeof db.events>;
export type AlertLogRecord = Row<typeof db.emailAlertLogs>;
export type RoleRecord = Row<typeof db.roles>;
/** User as exposed by the API — never includes the password hash or raw avatar bytes. */
export type UserRecord = Omit<Row<typeof db.users>, "passwordHash" | "avatar">;

/** Standard list envelope used by collection endpoints. */
export interface ListResponse<T> {
  items: T[];
}
export interface ItemResponse<T> {
  item: T;
}
export interface ApiErrorBody {
  error: string;
  details?: unknown;
}

/** A customer as listed: without the logo itself (GET /api/customers/:id/logo serves it). */
export type CustomerItem = Omit<CustomerRecord, "logo"> &
  Commentable & {
    hasLogo: boolean;
    serviceCount: number;
    contacts: CustomerContactRecord[];
    /** All services the customer bought (Customer → History tab & Products & Licenses summary). */
    licenses: CustomerLicense[];
  };

/** A service / product a customer has bought (Customer → History tab), one row per Service Number. */
export interface CustomerLicense {
  serviceId: number;
  serviceNumber: string;
  pid: string | null;
  serviceTitle: string;
  serviceTypes: ServiceType[];
  serviceStatus: ServiceStatus;
  priceIdr: number;
  startDate: string;
  endDate: string;
  recogStatus: string;
  recogDate: string | null;
  productName: string | null;
  solutionName: string | null;
  licenseType: LicenseType | null;
  licenseQty: number;
}

export type PartnerItem = PartnerRecord & {
  contacts: PartnerContactRecord[];
};

type PriceFields = "installPriceIdr" | "pmPriceIdr" | "pmCount" | "cmPriceIdr" | "cmCount" | "licenseQty";

/** A service number as the API returns it: types never null, status follows the End Date, breakdown fields are numbers. */
export type ServiceView = Omit<ServiceRecord, "serviceTypes" | "status" | "licenseType" | PriceFields> & {
  serviceTypes: ServiceType[];
  status: ServiceStatus;
  licenseType: LicenseType | null;
} & Record<PriceFields, number>;

export type ServiceItem = ServiceView & {
  customerName: string | null;
  customerEmail: string | null;
  partnerName: string | null;
  productName: string | null;
  solutionName: string | null;
};

/** Records in Implementation, Corrective, and Preventive menus linked to a Service Number. */
export interface ServiceLinkedRecords {
  implementations: Array<{
    id: number;
    projectCode: string;
    title: string;
    projectType: string;
    status: string;
    progressPct: number;
    targetGoLive: string | null;
    goLiveAt: string | null;
    leadName: string | null;
    milestonesDone: number;
    milestonesTotal: number;
    blockers: string | null;
  }>;
  corrective: {
    record: {
      id: number;
      recordCode: string;
      status: RecordStatus;
      statusDate: string;
      quota: number;
      unlimited: boolean;
      used: number;
      done: number;
    } | null;
    tickets: Array<{
      id: number;
      recordId: number | null;
      sequence: number | null;
      ticketsUsed: number;
      ticketCode: string;
      title: string;
      severity: string;
      status: string;
      assigneeName: string | null;
      reportedAt: string;
      dueDate: string | null;
      resolvedAt: string | null;
    }>;
  };
  preventive: {
    record: {
      id: number;
      recordCode: string;
      status: RecordStatus;
      statusDate: string;
      quota: number;
      used: number;
      done: number;
    } | null;
    visits: Array<{
      id: number;
      recordId: number | null;
      sequence: number | null;
      planCode: string;
      title: string;
      status: string;
      scheduledDate: string;
      lastCompletedAt: string | null;
      assigneeName: string | null;
    }>;
  };
}

/** Where a saved service number was automatically added (Installation → Implementation, Preventive → Preventive). */
export interface ServiceAssignment {
  menu: "Implementation" | "Preventive" | "Corrective";
  /** Code of the record that was created, e.g. "IMP-2026-004", "PMR-2026-002 (4 visits)". */
  code: string;
}

/** A Corrective or Preventive record with the Service Number it belongs to (its "General Info"). */
export interface MaintenanceRecordBase {
  id: number;
  recordCode: string;
  kind: MaintenanceKind;
  serviceNumberId: number;
  /** OnGoing → BAST (BAST button) → PO/Closed (Service Number set to Recog). */
  status: RecordStatus;
  /** Day the status last changed (the record's creation day while it is still OnGoing from the start). */
  statusDate: string;
  bastAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Tabs the service allows: its CM amount (Corrective) or PM amount (Preventive). With CM Option
   * Unlimited: the tabs used so far plus one.
   */
  quota: number;
  /** Corrective record of a service with CM Option Unlimited: no ticket limit. */
  unlimited: boolean;
  service: ServiceItem;
}

export type CorrectiveRecordItem = MaintenanceRecordBase & {
  /** CM tickets used so far (a problem can use several), and how many of them are Resolved / Closed. */
  used: number;
  done: number;
  /** The open ticket being worked on (lowest tab not yet finished), if any. */
  current: CorrectiveItem | null;
};

export type PreventiveRecordItem = MaintenanceRecordBase & {
  /** Planned visits, and how many are Completed. */
  used: number;
  done: number;
  /** The visit that is up next (lowest tab not yet completed), if any. */
  current: PreventiveItem | null;
};

/** One tab: its ticket / visit (null = not logged yet) and whether it is locked behind the previous tab. */
export interface MaintenanceSlot<T> {
  sequence: number;
  item: T | null;
  locked: boolean;
  /**
   * 1 on the tab where the ticket was logged; 2, 3, … on the next tabs when one problem used
   * several CM tickets (those tabs show the same ticket).
   */
  part: number;
}

export interface CorrectiveRecordDetail {
  record: CorrectiveRecordItem;
  slots: MaintenanceSlot<CorrectiveItem>[];
}

export interface PreventiveRecordDetail {
  record: PreventiveRecordItem;
  slots: MaintenanceSlot<PreventiveItem>[];
}

/** Response of creating / updating a service number. */
export interface ServiceSaveResponse {
  item: ServiceView;
  assigned: ServiceAssignment[];
  /** Things the user should know, e.g. a menu record that could not be created, or an expired contract. */
  notes: string[];
}

export type ProductItem = Omit<ProductRecord, "logo"> & {
  hasLogo: boolean;
  /** Service Numbers using the product. */
  serviceCount: number;
  /** Users the product is assigned to (Team → Product Assigned). */
  assignedUsers: Array<{ id: number; name: string }>;
  targetCount: number;
};

export type SolutionItem = SolutionRecord & {
  productName: string | null;
  categories: Array<{ id: number; name: string }>;
  serviceCount: number;
};

/** A product's target of the year and how much of it has been recognized. */
export type ProductTargetItem = Omit<ProductTargetRecord, "recognizedProductsIdr"> & {
  productName: string;
  /** Manual Recognize - Product Rupiah entered on the target. */
  recognizedProductsIdr: number;
  /** License prices of Recog Service Numbers of the product, recognized within the period. */
  serviceProductsIdr: number;
  /** Total Products achievement = recognizedProductsIdr + serviceProductsIdr. */
  achievedProductsIdr: number;
  /** Installation + Maintenance (PM + CM) prices of those Service Numbers. */
  achievedServicesIdr: number;
  recogServiceCount: number;
  /** Users the product is assigned to. */
  userIds: number[];
};

export interface TeamSlotUser {
  id: number;
  name: string;
  jobTitle: string;
}

export type TeamItem = TeamRecord & {
  bod: TeamSlotUser | null;
  gm: TeamSlotUser | null;
  agm: TeamSlotUser | null;
  manager: TeamSlotUser | null;
  leader: TeamSlotUser | null;
  members: TeamSlotUser[];
};

export type EventItem = EventRecord & { createdByName: string | null };
export interface EventsResponse {
  items: EventItem[];
  logs: AlertLogRecord[];
}

export type TeamMember = Pick<
  UserRecord,
  "id" | "name" | "email" | "jobTitle" | "department" | "phone" | "avatarColor" | "availability" | "isActive" | "roleId" | "teamId" | "lastLoginAt" | "createdAt" | "updatedAt"
> & { hasAvatar: boolean; roleName: string; roleSlug: string; teamName: string | null; productIds: number[] };

export type RoleItem = RoleRecord & { memberCount: number };
export interface PermissionDefinition {
  key: string;
  module: string;
  label: string;
}
export interface RolesResponse {
  items: RoleItem[];
  availablePermissions: readonly PermissionDefinition[];
}

export interface CommentItem {
  id: number;
  entityType: string;
  entityId: number;
  body: string;
  createdAt: string;
  authorId: number | null;
  authorName: string | null;
  authorJobTitle: string | null;
  authorAvatarColor: string | null;
  /** Set when the author edited the comment. */
  updatedAt: string | null;
}

/** Dropdown data + sidebar badge counts loaded once per session. */
export interface LookupsData {
  customers: Array<{ id: number; name: string; code: string }>;
  partners: Array<{ id: number; name: string; code: string }>;
  products: Array<{ id: number; name: string; status: string; hasLogo: boolean }>;
  solutions: Array<{ id: number; productId: number | null; name: string; status: string; categories: Array<{ id: number; name: string }> }>;
  jobTitles: Array<{ id: number; name: string; hierarchyTier: JobTitleTier; rank: number }>;
  teams: Array<{ id: number; name: string }>;
  services: Array<{ id: number; serviceNumber: string; title: string; customerId: number; serviceTypes: ServiceType[] }>;
  users: Array<{ id: number; name: string; email: string; jobTitle: string; avatarColor: string; hasAvatar: boolean; updatedAt: string; availability: string; isActive: boolean; teamId: number | null }>;
  roles: Array<{ id: number; name: string; slug: string }>;
  badges: { corrective: number; preventive: number; pipeline: number; events: number };
}

export type ActivityItem = Wire<(typeof db.activities)["$inferSelect"]> & { actorName: string | null };

/** One item in the top-bar notification bell (GET /api/notifications). */
export interface NotificationItem {
  /** Stable key, e.g. "corrective-12". */
  id: string;
  module: "corrective" | "preventive" | "implementation" | "poc" | "service";
  /** critical = breached / overdue; warning = at risk / due soon / expiring. */
  level: "critical" | "warning";
  /** Record code, e.g. "CM-2026-001". */
  code: string;
  title: string;
  /** Countdown label, e.g. "Breached 2h ago", "Due today", "Contract ends in 12d". */
  status: string;
  customerName: string | null;
  /** Page that opens the record: `${path}?open=${recordId}` (for Corrective / Preventive, the record page and the ticket / visit id). */
  path: string;
  recordId: number;
}

export interface NotificationsResponse {
  items: NotificationItem[];
  counts: { critical: number; warning: number };
}

/** One entry in the Recycle Bin (GET /api/recycle-bin). */
export interface RecycleBinItem {
  id: number;
  /** Module key, e.g. "corrective", "customer". */
  module: string;
  moduleLabel: string;
  entityId: number;
  code: string;
  title: string;
  /** Rows deleted along with it, e.g. "+ 2 service numbers". */
  includes: string | null;
  deletedAt: string;
  deletedByName: string | null;
  /** When the entry is purged automatically. */
  purgeAt: string;
}

export interface RecycleBinResponse {
  items: RecycleBinItem[];
  retentionDays: number;
}
