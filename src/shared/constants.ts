// Domain constants shared by the browser UI and the API (no server imports here).

export const CORRECTIVE_STAGES = ["Reported", "Diagnosing", "In Repair", "Resolved", "Closed"] as const;
/** Stages where work is finished (Resolved = fix applied, Closed = customer confirmed). */
export const CORRECTIVE_DONE_STAGES = ["Resolved", "Closed"] as const;
export const isCorrectiveDone = (status: string) => (CORRECTIVE_DONE_STAGES as readonly string[]).includes(status);

/** Default SLA (hours to resolve) by priority, used when no SLA target date is given. */
export const SLA_HOURS_BY_SEVERITY: Record<string, number> = { Critical: 4, High: 8, Medium: 24, Low: 72 };

export const CM_SOURCES = ["Phone", "Email", "Portal", "WhatsApp", "Monitoring Alert", "Walk-in"] as const;

/** Category → subcategories for corrective tickets (drives reporting). */
export const CM_CATEGORIES: Record<string, readonly string[]> = {
  Network: ["Link Down", "Packet Loss / Latency", "Routing / BGP", "Switching / VLAN", "Wireless"],
  Security: ["Firewall", "VPN", "Endpoint / EDR", "SIEM / Logging", "Authentication / SSO"],
  "Server & Storage": ["Hardware Failure", "OS / Patching", "Storage / Backup", "Virtualization"],
  Application: ["Error Message", "Performance", "Integration / API", "Licensing"],
  "Account & Access": ["Account Lockout", "Password Reset", "Permission Request"],
  "Email & Collaboration": ["Delivery Failure", "Mailbox", "Spam / Phishing"],
  "Power & Facility": ["UPS / Power", "Cooling", "Physical Damage"],
  Other: ["General"],
};
export const CM_CATEGORY_NAMES = Object.keys(CM_CATEGORIES);
export const SEVERITIES = ["Critical", "High", "Medium", "Low"] as const;

export const PREVENTIVE_STAGES = ["Scheduled", "In Progress", "Verification", "Completed"] as const;
export const PM_FREQUENCIES = ["Monthly", "Quarterly", "Semi-Annual", "Annual"] as const;

export const IMPLEMENTATION_STAGES = ["Kickoff", "Configuration", "UAT / Staging", "Go-Live"] as const;

export const POC_STAGES = ["Scoping", "Active Trial", "Evaluation", "Approved"] as const;
export const POC_OUTCOMES = ["Pending", "Success", "Extended", "Dropped"] as const;

export const PIPELINE_STAGES = ["Contacted", "Negotiation", "Offer Sent", "Deal Closed"] as const;


export const CUSTOMER_TIERS = ["Enterprise", "Mid-Market", "SMB"] as const;
export const CUSTOMER_STATUSES = ["Active", "Onboarding", "Prospect", "Inactive"] as const;

export const PARTNER_TYPES = ["Vendor / Principal", "System Integrator", "Reseller", "Subcontractor"] as const;
export const PARTNER_TIERS = ["Platinum", "Gold", "Silver", "Authorized"] as const;
export const PARTNER_STATUSES = ["Active", "Onboarding", "Inactive"] as const;

export const SLA_TIERS = ["24x7 Platinum", "8x5 Gold", "Standard"] as const;
/**
 * CM Option of a service. Standard and Managed Service allow the CM amount of tickets; Unlimited has no
 * limit (the Corrective record always has one more free tab).
 */
export const CM_OPTIONS = ["Standard", "Managed Service", "Unlimited"] as const;
export type CmOption = (typeof CM_OPTIONS)[number];
export const isUnlimitedCm = (option: string | null | undefined) => option === "Unlimited";

/**
 * Never typed in (see shared/serviceRules.ts): Closed once the service is Recog; otherwise it follows
 * the End Date (Active → Expiring Soon → Expired).
 */
export const SERVICE_STATUSES = ["Active", "Expiring Soon", "Expired", "Closed"] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];
/** A service is "Expiring Soon" once this many months (or fewer) are left to its End Date. */
export const SERVICE_EXPIRING_MONTHS = 3;

/**
 * What a service number is for. The form offers Installation and Maintenance; Maintenance is
 * stored as its two kinds, Preventive and/or Corrective, so "Maintenance" itself is never saved.
 * Installation → Implementation menu · Preventive → Preventive menu · Corrective → Corrective menu.
 */
export const SERVICE_TYPES = ["Installation", "Preventive", "Corrective"] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];
export const MAINTENANCE_TYPES = ["Preventive", "Corrective"] as const satisfies readonly ServiceType[];

/** License of the product a Service Number delivers (NFR = Not For Resale). */
export const LICENSE_TYPES = ["Perpetual", "Subscription", "Trial", "NFR"] as const;
export type LicenseType = (typeof LICENSE_TYPES)[number];
/** Upper bound for a service's License Qty. */
export const LICENSE_MAX_QTY = 1_000_000;

/**
 * Corrective / Preventive records: one per Service Number, created from it. A record has a tab per
 * CM / PM (the amount on the service); each tab unlocks when the one before it is finished.
 */
export const MAINTENANCE_KINDS = ["corrective", "preventive"] as const;
export type MaintenanceKind = (typeof MAINTENANCE_KINDS)[number];
export const MAINTENANCE_RECORD_PREFIX: Record<MaintenanceKind, string> = { corrective: "CMR", preventive: "PMR" };
/** Upper bound for the PM / CM amount on a service (= tabs on its record). */
export const MAINTENANCE_MAX_SLOTS = 60;

/**
 * Status of a Corrective / Preventive record (General Info → Status): OnGoing while the contract runs,
 * BAST once the BAST button is pressed (final), PO/Closed when its Service Number is set to Recog.
 */
export const RECORD_STATUSES = ["OnGoing", "BAST", "PO/Closed"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export const PRODUCT_STATUSES = ["Active", "Not Active"] as const;
/** Solution lifecycle: Active, EOL (End of Life), EOS (End of Support). */
export const SOLUTION_STATUSES = ["Active", "EOL", "EOS"] as const;
export const SOLUTION_STATUS_LABELS: Record<(typeof SOLUTION_STATUSES)[number], string> = {
  Active: "Active",
  EOL: "EOL (End of Life)",
  EOS: "EOS (End of Support)",
};
/** Revenue recognition of a Service Number, set by hand. */
export const RECOG_STATUSES = ["Not Recog", "Recog"] as const;
export type RecogStatus = (typeof RECOG_STATUSES)[number];

export const EVENT_TYPES = [
  "PM Reminder",
  "SLA Alert",
  "Contract Renewal",
  "POC Review",
  "Implementation Milestone",
  "Weekly Report",
  "Custom Event",
] as const;
export const EVENT_MODULES = ["corrective", "preventive", "implementation", "poc", "service", "pipeline", "general"] as const;
export const EVENT_RECURRENCES = ["Once", "Daily", "Weekly", "Monthly"] as const;
export const EVENT_STATUSES = ["Scheduled", "Sent", "Paused", "Failed"] as const;

export const AVAILABILITIES = ["Online", "On Duty", "Away", "Offline"] as const;

/** Sign out after this many minutes without activity (Settings → Session). */
export const SESSION_TIMEOUT_OPTIONS = [15, 30, 60, 120, 240, 480, 1440] as const;
export const DEFAULT_SESSION_TIMEOUT_MINUTES = 60;
export function sessionTimeoutLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? "" : "s"}`;
  const hours = minutes / 60;
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

export const COMMENT_ENTITY_TYPES = ["corrective", "preventive", "implementation", "poc", "pipeline", "customer"] as const;

/** File types the app will show inline (preview); everything else is download-only. */
export const PREVIEWABLE_MIME = ["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain", "text/csv"] as const;

// ---- Preventive maintenance ----------------------------------------------------

/** Equipment / service domain → item type for preventive visits. */
export const PM_CATEGORIES: Record<string, readonly string[]> = {
  Network: ["Router", "Switch", "Wireless AP", "SD-WAN / Link"],
  Security: ["Firewall", "VPN Gateway", "Endpoint / EDR", "SIEM / Logging"],
  "Server & Storage": ["Server Hardware", "OS Patching", "Backup Verification", "Storage Array", "Virtualization"],
  "Power & Facility": ["UPS", "Generator", "Cooling / HVAC", "Rack & Cabling"],
  Application: ["Health Check", "License Renewal", "Certificate Renewal"],
  Other: ["General"],
};
export const PM_CATEGORY_NAMES = Object.keys(PM_CATEGORIES);

/** Standard inspection steps per item type (pre-filled on new plans; editable). */
export const PM_CHECKLIST_TEMPLATES: Record<string, readonly string[]> = {
  Router: ["Check firmware version & advisories", "Review interface errors / CRC", "Verify routing table & BGP sessions", "Back up configuration", "Check CPU / memory / temperature"],
  Switch: ["Check firmware version & advisories", "Review port errors & STP topology", "Verify uplink redundancy", "Back up configuration", "Check PoE budget & temperature"],
  Firewall: ["Review firmware version & advisories", "Check HA sync status", "Review unused / shadowed rules", "Back up configuration", "Check CPU / memory / session usage"],
  "VPN Gateway": ["Check certificate expiry", "Review active tunnels & failures", "Verify MFA / RADIUS integration", "Back up configuration"],
  "Server Hardware": ["Check hardware health (iLO / iDRAC)", "Review disk / RAID status", "Check fans, PSU and temperature", "Review system event log"],
  "OS Patching": ["Snapshot / back up before patching", "Apply approved patches", "Reboot & verify services", "Document installed KBs / packages"],
  "Backup Verification": ["Check last backup job results", "Test-restore a sample", "Verify retention & offsite copy", "Check backup storage capacity"],
  UPS: ["Run battery self-test", "Check load percentage", "Review alarms & event log", "Verify input / output voltage", "Check room temperature & vents"],
  Generator: ["Run test start under load", "Check fuel level", "Inspect battery & charger", "Review maintenance log"],
  "Health Check": ["Review application logs for errors", "Check response time / availability", "Verify integrations", "Check disk / database growth"],
  "Certificate Renewal": ["List certificates expiring in 60 days", "Renew / replace certificates", "Verify chain & bindings", "Update inventory"],
};
export const PM_DEFAULT_CHECKLIST = [
  "Verify backup & rollback readiness",
  "Run health inspection & capture metrics",
  "Review logs for errors",
  "Update documentation",
] as const;

/** Months between visits for each frequency. */
export const PM_FREQUENCY_MONTHS: Record<string, number> = { Monthly: 1, Quarterly: 3, "Semi-Annual": 6, Annual: 12 };
/** A visit counts as "due soon" this many days ahead. */
export const PM_DUE_SOON_DAYS = 3;

// ---- Implementations -------------------------------------------------------------

export const IMPLEMENTATION_TYPES = [
  "Network Deployment",
  "Security Deployment",
  "Data Center / Cloud",
  "Software Rollout",
  "Managed Service Onboarding",
  "Migration / Upgrade",
  "Other",
] as const;
/** Lead is reminded this many days before the target go-live. */
export const IMPL_DUE_SOON_DAYS = 7;
/** Plan pre-filled on every new project (the form and the Service Number auto-assign both use it). */
export const IMPLEMENTATION_DEFAULT_MILESTONES = [
  "Kickoff & design sign-off",
  "Configuration complete",
  "UAT passed",
  "Production cut-over",
  "Handover to support",
] as const;

// ---- POC -------------------------------------------------------------------------

/** Decisions that end (Success, Dropped) or prolong (Extended) a POC. */
export const POC_DECISIONS = ["Success", "Extended", "Dropped"] as const;
export const isPocFinished = (outcome: string) => outcome === "Success" || outcome === "Dropped";
/** Lead is reminded this many days before the review date. */
export const POC_DUE_SOON_DAYS = 3;

/** Deleted records stay in the Recycle Bin this long, then are purged for good. */
export const RECYCLE_BIN_DAYS = 30;

/** Longest customer logo accepted, as a data URL (about 1 MB of picture). The UI shrinks logos well below this. */
export const MAX_LOGO_CHARS = 1_400_000;

/**
 * Fixed canvas size (px) every uploaded logo is normalized into (2.5 : 1, matching the 2.0 in × 0.8 in
 * report logo slot at 300 DPI and the uniform logo boxes in the UI).
 */
export const LOGO_WIDTH = 600;
export const LOGO_HEIGHT = 240;
export const LOGO_PADDING = 16;

/** User profile picture size (square PNG / JPEG) and data URL limit. */
export const AVATAR_SIZE = 256;
export const MAX_AVATAR_CHARS = 500_000;

/** Organizational hierarchy tiers for Job Titles and Teams (BOD → GM → AGM → Manager → Leader → Member). */
export const JOB_TITLE_TIERS = ["BOD", "GM", "AGM", "Manager", "Leader", "Member"] as const;
export type JobTitleTier = (typeof JOB_TITLE_TIERS)[number];

export const JOB_TITLE_TIER_LABELS: Record<JobTitleTier, string> = {
  BOD: "BOD",
  GM: "General Manager (GM)",
  AGM: "Associate General Manager (AGM)",
  Manager: "Manager",
  Leader: "Team Leader",
  Member: "Member",
};

export const JOB_TITLE_TIER_RANK: Record<JobTitleTier, number> = {
  BOD: 1,
  GM: 2,
  AGM: 3,
  Manager: 4,
  Leader: 5,
  Member: 6,
};

/** Default Job Titles seeded in User Management → Job Titles. */
export const DEFAULT_JOB_TITLES: ReadonlyArray<{ name: string; hierarchyTier: JobTitleTier; rank: number }> = [
  { name: "BOD", hierarchyTier: "BOD", rank: 1 },
  { name: "General Manager", hierarchyTier: "GM", rank: 2 },
  { name: "Associate General Manager", hierarchyTier: "AGM", rank: 3 },
  { name: "Manager", hierarchyTier: "Manager", rank: 4 },
  { name: "Team Leader", hierarchyTier: "Leader", rank: 5 },
  { name: "Product Manager", hierarchyTier: "Member", rank: 6 },
  { name: "Presales / Technical Consultant", hierarchyTier: "Member", rank: 6 },
  { name: "System Engineer", hierarchyTier: "Member", rank: 6 },
];
