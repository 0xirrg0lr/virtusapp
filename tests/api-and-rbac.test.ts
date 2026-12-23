import assert from "node:assert/strict";
import test from "node:test";
import { sampleReport } from "./fixtures/cmReportSample";

const BASE_URL = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000";
// The database starts empty except for the bootstrap admin (see src/db/seed.ts).
const ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.TEST_ADMIN_PASSWORD ?? "";
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  throw new Error("Set TEST_ADMIN_EMAIL and TEST_ADMIN_PASSWORD (the bootstrap Super Admin) to run the tests.");
}

async function api(path: string, options: RequestInit = {}, cookie?: string) {
  const headers = new Headers(options.headers);
  if (cookie) headers.set("cookie", cookie);
  if (options.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers,
    redirect: "manual",
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { res, status: res.status, json, text };
}

/** A tiny valid PNG: every new customer needs a logo (reports print it). */
const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAYAAAB/qH1jAAAAEklEQVR4nGMQy1jzHxkzoAsAABn9EUkHQXJ9AAAAAElFTkSuQmCC";

/** YYYY-MM-DD, `days` from today (UTC) — contract dates in tests are relative so they never go stale. */
const dayOffset = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

interface MaintenanceSetup {
  customerId: number;
  serviceId: number;
  correctiveRecordId: number | null;
  preventiveRecordId: number | null;
}

/**
 * A customer and a Service Number with the given types. Corrective / Preventive records are created
 * from the service (with cmCount / pmCount tabs); their ids are returned.
 */
async function maintenanceService(
  cookie: string,
  opts: { types: string[]; cmCount?: number; pmCount?: number; cmOption?: string; startDays?: number; endDays?: number; label?: string }
): Promise<MaintenanceSetup> {
  const stamp = `${Date.now()}${Math.round(Math.random() * 1e5)}`;
  const label = opts.label ?? "Maint";
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, cookie);
  const cust = await post("/api/customers", { name: `${label} Cust ${stamp}`, industry: "Telecom", contactName: "Main Contact", contactEmail: "contact@cust.example", logo: LOGO });
  assert.equal(cust.status, 201, JSON.stringify(cust.json));
  const customerId = (cust.json as { item: { id: number } }).item.id;
  const srv = await post("/api/services", {
    serviceNumber: `SRV-${label.toUpperCase()}-${stamp}`,
    title: `${label} service`,
    serviceTypes: opts.types,
    cmCount: opts.cmCount ?? 0,
    pmCount: opts.pmCount ?? 0,
    ...(opts.cmOption && { cmOption: opts.cmOption }),
    startDate: dayOffset(opts.startDays ?? -10),
    endDate: dayOffset(opts.endDays ?? 365),
    customerId,
  });
  assert.equal(srv.status, 201, JSON.stringify(srv.json));
  const serviceId = (srv.json as { item: { id: number } }).item.id;
  const recordOf = async (kind: string) =>
    ((await api(`/api/maintenance/${kind}/records`, {}, cookie)).json as { items: Array<{ id: number; serviceNumberId: number }> }).items.find(
      (r) => r.serviceNumberId === serviceId
    )?.id ?? null;
  return { customerId, serviceId, correctiveRecordId: await recordOf("corrective"), preventiveRecordId: await recordOf("preventive") };
}

/** Delete the customer: its service, records, tickets and visits go with it to the Recycle Bin. */
async function dropMaintenanceService(cookie: string, setup: MaintenanceSetup) {
  assert.equal((await api(`/api/customers/${setup.customerId}`, { method: "DELETE" }, cookie)).status, 200);
}

/** Body to log Corrective `sequence` on a record. */
const cmTicket = (recordId: number, sequence: number, extra: Record<string, unknown> = {}) => ({
  recordId,
  sequence,
  title: `Corrective ${sequence} test`,
  description: "Automated corrective test",
  severity: "High",
  category: "Network",
  subcategory: "Link Down",
  source: "Phone",
  ticketsReason: "One link down at a single site",
  ...extra,
});

type Slot<T> = { sequence: number; locked: boolean; item: T | null; part?: number };

async function loginAs(email: string, password = ADMIN_PASSWORD): Promise<string> {
  const { res, status, json } = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  assert.equal(status, 200, `Login failed for ${email}: ${JSON.stringify(json)}`);
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "Expected Set-Cookie header");
  return setCookie.split(";")[0];
}

test("All UI routes return HTTP 200", async () => {
  const routes = [
    "/",
    "/login",
    "/corrective",
    "/preventive",
    "/implementations",
    "/poc",
    "/pipeline",
    "/customers",
    "/services",
    "/products",
    "/events",
    "/reports",
    "/team",
    "/settings",
    "/recycle-bin",
  ];
  for (const route of routes) {
    const res = await fetch(`${BASE_URL}${route}`);
    assert.equal(res.status, 200, `Expected 200 for ${route}`);
  }
});

test("Health & authentication boundary checks", async () => {
  const health = await api("/api/health");
  assert.equal(health.status, 200);
  assert.equal((health.json as { ok: boolean; database: string }).ok, true);
  assert.equal((health.json as { ok: boolean; database: string }).database, "postgresql");
  // Attachments (and their Google Drive storage) were removed: the API no longer exists
  assert.equal((await fetch(`${BASE_URL}/api/attachments`)).status, 404);
  assert.equal((await fetch(`${BASE_URL}/api/attachments/config`)).status, 404);
  // The exchange rate (Kurs) was removed from the Dashboard
  assert.equal((await fetch(`${BASE_URL}/api/fx`)).status, 404);

  for (const endpoint of [
    "/api/dashboard",
    "/api/maintenance/corrective",
    "/api/maintenance/preventive",
    "/api/implementations",
    "/api/poc",
    "/api/pipeline",
    "/api/customers",
    "/api/partners",
    "/api/services",
    "/api/products",
    "/api/solutions",
    "/api/product-targets",
    "/api/teams",
    "/api/events",
    "/api/reports",
    "/api/users",
    "/api/roles",
    "/api/settings",
    "/api/maintenance/corrective/report-template",
    "/api/maintenance/corrective/1/report",
    "/api/maintenance/corrective/1/report/pdf",
  ]) {
    const unauth = await api(endpoint);
    assert.equal(unauth.status, 401, `${endpoint} must require authentication`);
  }
});

/** Create a throw-away user with the given role; returns its id, email and password. */
async function createTempUser(adminCookie: string, roleSlug: string) {
  const roles = await api("/api/roles", {}, adminCookie);
  const role = (roles.json as { items: Array<{ id: number; slug: string }> }).items.find((r) => r.slug === roleSlug);
  assert.ok(role, `role ${roleSlug} must exist`);
  const email = `test-${roleSlug}-${Date.now()}@vms-test.example`;
  const password = "test-password-123";
  const res = await api(
    "/api/users",
    { method: "POST", body: JSON.stringify({ name: `Test ${roleSlug}`, email, password, jobTitle: "QA", roleId: role.id }) },
    adminCookie
  );
  assert.equal(res.status, 201, JSON.stringify(res.json));
  return { id: (res.json as { item: { id: number } }).item.id, email, password };
}

test("RBAC enforcement across Viewer, Field Engineer, and Super Admin", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const viewer = await createTempUser(adminCookie, "viewer");
  const engineer = await createTempUser(adminCookie, "field_engineer");

  const viewerCookie = await loginAs(viewer.email, viewer.password);
  const dash = await api("/api/dashboard", {}, viewerCookie);
  assert.equal(dash.status, 200);

  const cmDeny = await api(
    "/api/maintenance/corrective",
    {
      method: "POST",
      body: JSON.stringify({
        title: "Unauthorized ticket",
        description: "Should fail for viewer",
      }),
    },
    viewerCookie
  );
  assert.equal(cmDeny.status, 403);

  const settingsDeny = await api("/api/settings", {}, viewerCookie);
  assert.equal(settingsDeny.status, 403);

  const engineerCookie = await loginAs(engineer.email, engineer.password);
  const setup = await maintenanceService(adminCookie, { types: ["Corrective"], cmCount: 2, label: "Rbac" });
  assert.ok(setup.correctiveRecordId, "a Corrective record is created from the service");
  const engCreateCm = await api(
    "/api/maintenance/corrective",
    { method: "POST", body: JSON.stringify(cmTicket(setup.correctiveRecordId, 1, { title: "Test Optical Power Check", severity: "Low", status: "Reported" })) },
    engineerCookie
  );
  assert.equal(engCreateCm.status, 201, JSON.stringify(engCreateCm.json));
  const createdId = (engCreateCm.json as { item: { id: number } }).item.id;

  // Field engineer cannot delete maintenance or manage users
  const engDeleteDeny = await api(
    `/api/maintenance/corrective/${createdId}`,
    { method: "DELETE" },
    engineerCookie
  );
  assert.equal(engDeleteDeny.status, 403);

  const engUserDeny = await api(
    "/api/users",
    {
      method: "POST",
      body: JSON.stringify({
        name: "Bad",
        email: "bad@virtusms.io",
        password: "password123",
        jobTitle: "Eng",
        roleId: 1,
      }),
    },
    engineerCookie
  );
  assert.equal(engUserDeny.status, 403);

  const cleanup = await api(
    `/api/maintenance/corrective/${createdId}`,
    { method: "DELETE" },
    adminCookie
  );
  assert.equal(cleanup.status, 200);
  await dropMaintenanceService(adminCookie, setup);

  for (const u of [viewer, engineer]) {
    const del = await api(`/api/users/${u.id}`, { method: "DELETE" }, adminCookie);
    assert.equal(del.status, 200);
  }
});

test("All modules CRUD, Comments, Event Reminder Alerting & Reporting CSV flow", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);

  // 1. Business Partner & Customer CRUD
  const ptrRes = await api(
    "/api/partners",
    {
      method: "POST",
      body: JSON.stringify({
        name: "Test Partner Net",
        partnerType: "Vendor / Principal",
        tier: "Gold",
        specialization: "Optical Transport",
        contactName: "Samira Khan",
        contactEmail: "samira@partner.example",
      }),
    },
    adminCookie
  );
  assert.equal(ptrRes.status, 201);
  const partnerId = (ptrRes.json as { item: { id: number } }).item.id;

  const custRes = await api(
    "/api/customers",
    {
      method: "POST",
      body: JSON.stringify({
        name: "Test Verification Corp",
        industry: "Telecom",
        tier: "Enterprise",
        status: "Active",
        contactName: "Alex Rivera",
        contactEmail: "alex@testcorp.example",
        logo: LOGO,
      }),
    },
    adminCookie
  );
  assert.equal(custRes.status, 201, JSON.stringify(custRes.json));
  const customerId = (custRes.json as { item: { id: number } }).item.id;

  // A new customer needs its logo first; it must be a PNG / JPEG picture
  const custBody = { name: "No Logo Corp", industry: "Telecom", contactName: "Nora", contactEmail: "nora@nologo.example" };
  const noLogo = await api("/api/customers", { method: "POST", body: JSON.stringify(custBody) }, adminCookie);
  assert.equal(noLogo.status, 400);
  assert.match((noLogo.json as { error: string }).error, /logo/i);
  const badLogo = await api("/api/customers", { method: "POST", body: JSON.stringify({ ...custBody, logo: "data:image/png;base64,AAAA" }) }, adminCookie);
  assert.equal(badLogo.status, 400, "bytes that are not a picture are refused");
  const svgLogo = await api("/api/customers", { method: "POST", body: JSON.stringify({ ...custBody, logo: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }) }, adminCookie);
  assert.equal(svgLogo.status, 400, "only PNG / JPEG (what the PDF can print)");
  type CustRow = { id: number; hasLogo: boolean; logo?: unknown };
  const listed = ((await api("/api/customers", {}, adminCookie)).json as { items: CustRow[] }).items.find((c) => c.id === customerId);
  assert.equal(listed?.hasLogo, true);
  assert.equal(listed && Object.hasOwn(listed, "logo"), false, "the list leaves the logo itself out");
  const logoRes = await api(`/api/customers/${customerId}/logo`, {}, adminCookie);
  assert.equal(logoRes.status, 200);
  assert.equal(logoRes.res.headers.get("content-type"), "image/png");
  assert.equal((await api(`/api/customers/${customerId}/logo`)).status, 401);
  // Editing keeps the logo unless a new one is sent; it can't be removed
  assert.equal((await api(`/api/customers/${customerId}`, { method: "PATCH", body: JSON.stringify({ industry: "Telecom & Cloud" }) }, adminCookie)).status, 200);
  assert.equal((await api(`/api/customers/${customerId}`, { method: "PATCH", body: JSON.stringify({ logo: null }) }, adminCookie)).status, 400);
  assert.equal((await api(`/api/customers/${customerId}`, { method: "PATCH", body: JSON.stringify({ logo: LOGO }) }, adminCookie)).status, 200);
  assert.equal((await api(`/api/customers/${customerId}/logo`, {}, adminCookie)).status, 200);

  // 2. Product & Service Number CRUD
  const prodRes = await api(
    "/api/products",
    {
      method: "POST",
      body: JSON.stringify({
        name: `Managed Optical Ring ${Date.now()}`,
        description: "Test managed solution",
      }),
    },
    adminCookie
  );
  assert.equal(prodRes.status, 201);
  const productId = (prodRes.json as { item: { id: number } }).item.id;

  const srvRes = await api(
    "/api/services",
    {
      method: "POST",
      body: JSON.stringify({
        serviceNumber: "SRV-TEST-9901",
        pid: "PID-TEST-9901",
        title: "Automated Integration Circuit",
        serviceTypes: ["Corrective", "Preventive"],
        slaTier: "24x7 Platinum",
        priceIdr: 999_999, // ignored: the total is calculated from the breakdown
        pmPriceIdr: 500,
        pmCount: 2,
        cmPriceIdr: 700,
        cmCount: 2,
        startDate: dayOffset(-30),
        endDate: dayOffset(400),
        customerId,
        partnerId,
        productId,
      }),
    },
    adminCookie
  );
  assert.equal(srvRes.status, 201);
  const serviceId = (srvRes.json as { item: { id: number } }).item.id;
  {
    // The list shows the new columns: PID, Partner, Service Type, Price Service, and an automatic status
    const list = await api("/api/services", {}, adminCookie);
    const row = (list.json as { items: Array<Record<string, unknown>> }).items.find((s) => s.id === serviceId);
    assert.ok(row);
    assert.equal(row.pid, "PID-TEST-9901");
    assert.equal(row.partnerName, "Test Partner Net");
    assert.deepEqual(row.serviceTypes, ["Preventive", "Corrective"]);
    assert.equal(row.priceIdr, 1200, "Price Service = PM 500 + CM 700");
    assert.equal(row.pmCount, 2);
    assert.equal(row.cmCount, 2);
    assert.equal(row.status, "Active");
    for (const gone of ["category", "siteLocation", "monthlyFeeIdr"]) assert.ok(!(gone in row), `${gone} must be gone`);
  }

  // 3. Preventive (planned from the service), Implementation, POC CRUD + Comment
  const pmRecords = (await api("/api/maintenance/preventive/records", {}, adminCookie)).json as { items: Array<{ id: number; serviceNumberId: number }> };
  const pmRecord = pmRecords.items.find((r) => r.serviceNumberId === serviceId);
  assert.ok(pmRecord, "the service's Preventive record exists");
  const pmDetail = (await api(`/api/maintenance/preventive/records/${pmRecord.id}`, {}, adminCookie)).json as { slots: Array<Slot<{ id: number }>> };
  assert.equal(pmDetail.slots.length, 2);
  const pmId = pmDetail.slots[0].item!.id;
  const pmRes = await api(
    `/api/maintenance/preventive/${pmId}`,
    { method: "PATCH", body: JSON.stringify({ checklist: [{ id: "1", label: "Check optics", done: true }] }) },
    adminCookie
  );
  assert.equal(pmRes.status, 200, JSON.stringify(pmRes.json));

  const impRes = await api(
    "/api/implementations",
    {
      method: "POST",
      body: JSON.stringify({
        title: "Test Rollout",
        description: "Stage 1 rollout",
        status: "Kickoff",
        progressPct: 25,
        customerId,
      }),
    },
    adminCookie
  );
  assert.equal(impRes.status, 201);
  const impId = (impRes.json as { item: { id: number } }).item.id;

  const pocRes = await api(
    "/api/poc",
    {
      method: "POST",
      body: JSON.stringify({
        title: "Test POC",
        description: "Evaluate latency",
        status: "Active Trial",
        successCriteria: "Latency < 20ms",
        customerId,
      }),
    },
    adminCookie
  );
  assert.equal(pocRes.status, 201);
  const pocId = (pocRes.json as { item: { id: number } }).item.id;

  const dealRes = await api(
    "/api/pipeline",
    {
      method: "POST",
      body: JSON.stringify({
        title: "Test Pipeline Deal",
        description: "Managed expansion",
        stage: "Contacted",
        dealValueIdr: 5000,
        customerId,
      }),
    },
    adminCookie
  );
  assert.equal(dealRes.status, 201, JSON.stringify(dealRes.json));
  const dealId = (dealRes.json as { item: { id: number; dealCode: string } }).item.id;
  assert.ok((dealRes.json as { item: { dealCode: string } }).item.dealCode.startsWith("PIP-"));
  // Closing a deal sets the probability to 100%
  const closed = await api(`/api/pipeline/${dealId}`, { method: "PATCH", body: JSON.stringify({ stage: "Deal Closed" }) }, adminCookie);
  assert.equal(closed.status, 200);
  assert.equal((closed.json as { item: { probabilityPct: number } }).item.probabilityPct, 100);
  const deals = await api("/api/pipeline", {}, adminCookie);
  assert.ok((deals.json as { items: Array<{ id: number }> }).items.some((d) => d.id === dealId));
  const dealComment = await api(
    "/api/comments",
    { method: "POST", body: JSON.stringify({ entityType: "pipeline", entityId: dealId, body: "Pipeline comment" }) },
    adminCookie
  );
  assert.equal(dealComment.status, 201);

  const commentRes = await api(
    "/api/comments",
    {
      method: "POST",
      body: JSON.stringify({
        entityType: "poc",
        entityId: pocId,
        body: "Automated integration test comment",
      }),
    },
    adminCookie
  );
  assert.equal(commentRes.status, 201);

  // 4. Custom Role create + delete
  const roleRes = await api(
    "/api/roles",
    {
      method: "POST",
      body: JSON.stringify({
        name: "Temp Test Role",
        description: "Integration check",
        permissions: ["dashboard:read"],
      }),
    },
    adminCookie
  );
  assert.equal(roleRes.status, 201);
  const roleId = (roleRes.json as { item: { id: number } }).item.id;

  // 5. Schedule due Event and run processor + test alert email
  const pastIso = new Date(Date.now() - 120_000).toISOString();
  const evtRes = await api(
    "/api/events",
    {
      method: "POST",
      body: JSON.stringify({
        title: "Automated Integration Reminder",
        description: "Verify email alert outbox dispatch",
        eventType: "Contract Renewal",
        linkedModule: "service",
        linkedRefCode: "SRV-TEST-9901",
        scheduledAt: pastIso,
        recurrence: "Once",
        reminderMinutesBefore: 0,
        recipientEmails: ["alerts-test@virtusms.io"],
        emailSubject: "[Integration Test] SRV-TEST-9901 Reminder",
        emailBody: "Automated alert pipeline check.",
      }),
    },
    adminCookie
  );
  assert.equal(evtRes.status, 201);
  const eventId = (evtRes.json as { item: { id: number } }).item.id;

  const procRes = await api("/api/events/process", { method: "POST", body: "{}" }, adminCookie);
  assert.equal(procRes.status, 200);
  const processed = procRes.json as {
    processedCount: number;
    logs: Array<{ eventId: number; status: string }>;
  };
  assert.ok(processed.processedCount >= 1);
  assert.ok(processed.logs.some((l) => l.eventId === eventId));

  const evList = await api("/api/events", {}, adminCookie);
  assert.equal(evList.status, 200);
  const logs = (evList.json as { logs: Array<{ subject: string }> }).logs;
  assert.ok(logs.some((l) => l.subject === "[Integration Test] SRV-TEST-9901 Reminder"));

  // 6. Verify CSV Report export & Email Digest dispatch
  const csvRes = await api("/api/reports?format=csv&scope=all", {}, adminCookie);
  assert.equal(csvRes.status, 200);
  assert.ok(csvRes.text.includes("SECTION,CODE,TITLE"));
  assert.ok(csvRes.text.includes("SRV-TEST-9901"));
  assert.ok(csvRes.text.includes("Pipeline Deal,PIP-"), "pipeline section in the CSV");
  const summary = await api("/api/reports", {}, adminCookie);
  assert.equal((summary.json as { pipelineByStage: unknown[] }).pipelineByStage.length, 4);

  const digestRes = await api(
    "/api/reports",
    {
      method: "POST",
      body: JSON.stringify({ recipients: ["exec-test@virtusms.io"] }),
    },
    adminCookie
  );
  assert.equal(digestRes.status, 200);

  // Cleanup all test records
  await api(`/api/events/${eventId}`, { method: "DELETE" }, adminCookie);
  await api(`/api/roles/${roleId}`, { method: "DELETE" }, adminCookie);
  assert.equal((await api(`/api/pipeline/${dealId}`, { method: "DELETE" }, adminCookie)).status, 200);
  await api(`/api/poc/${pocId}`, { method: "DELETE" }, adminCookie);
  await api(`/api/implementations/${impId}`, { method: "DELETE" }, adminCookie);
  // Planned visits follow the service's PM amount and can't be deleted one by one
  assert.equal((await api(`/api/maintenance/preventive/${pmId}`, { method: "DELETE" }, adminCookie)).status, 400);
  await api(`/api/services/${serviceId}`, { method: "DELETE" }, adminCookie);
  await api(`/api/products/${productId}`, { method: "DELETE" }, adminCookie);
  await api(`/api/customers/${customerId}`, { method: "DELETE" }, adminCookie);
  await api(`/api/partners/${partnerId}`, { method: "DELETE" }, adminCookie);
});

test("Corrective: resolution detail, activity history", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);

  const setup = await maintenanceService(adminCookie, { types: ["Corrective"], cmCount: 1, label: "History" });
  const created = await api(
    "/api/maintenance/corrective",
    { method: "POST", body: JSON.stringify(cmTicket(setup.correctiveRecordId!, 1, { title: "History flow test" })) },
    adminCookie
  );
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const id = (created.json as { item: { id: number; ticketCode: string } }).item.id;

  // Resolving without a resolution detail is refused
  const noDetail = await api(`/api/maintenance/corrective/${id}`, { method: "PATCH", body: JSON.stringify({ status: "Resolved" }) }, adminCookie);
  assert.equal(noDetail.status, 400);

  // Priority change is recorded
  const prio = await api(`/api/maintenance/corrective/${id}`, { method: "PATCH", body: JSON.stringify({ severity: "Critical" }) }, adminCookie);
  assert.equal(prio.status, 200);

  const resolved = await api(
    `/api/maintenance/corrective/${id}`,
    { method: "PATCH", body: JSON.stringify({ status: "Resolved", resolutionDetail: "Replaced the faulty SFP" }) },
    adminCookie
  );
  assert.equal(resolved.status, 200);

  const history = await api(`/api/activities?entityType=corrective&entityId=${id}`, {}, adminCookie);
  const categories = (history.json as { items: Array<{ category: string }> }).items.map((a) => a.category);
  for (const expected of ["Ticket Logged", "Priority Change", "Resolution"]) {
    assert.ok(categories.includes(expected), `activity "${expected}" missing: ${categories.join(", ")}`);
  }

  // System history cannot be deleted; notes can
  const sys = (history.json as { items: Array<{ id: number; type: string }> }).items.find((a) => a.type !== "Note");
  assert.ok(sys);
  const sysDel = await api(`/api/activities/${sys.id}`, { method: "DELETE" }, adminCookie);
  assert.equal(sysDel.status, 400);

  // Delete moves the ticket to the Recycle Bin: its history is kept until it is purged.
  const cleanup = await api(`/api/maintenance/corrective/${id}`, { method: "DELETE" }, adminCookie);
  assert.equal(cleanup.status, 200);
  const kept = await api(`/api/activities?entityType=corrective&entityId=${id}`, {}, adminCookie);
  assert.ok((kept.json as { items: unknown[] }).items.length > 0, "history kept while in the Recycle Bin");
  const bin = await api("/api/recycle-bin", {}, adminCookie);
  const entry = (bin.json as { items: Array<{ id: number; module: string; entityId: number }> }).items.find(
    (e) => e.module === "corrective" && e.entityId === id
  );
  assert.ok(entry, "ticket is in the Recycle Bin");
  const purge = await api(`/api/recycle-bin/${entry.id}`, { method: "DELETE" }, adminCookie);
  assert.equal(purge.status, 200);
  const after = await api(`/api/activities?entityType=corrective&entityId=${id}`, {}, adminCookie);
  assert.equal((after.json as { items: unknown[] }).items.length, 0);
  await dropMaintenanceService(adminCookie, setup);
});

test("Corrective: record tabs unlock in order, SLA default & breach alert, resolve → reopen → close (final), preview", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, adminCookie);
  const patch = (path: string, body: unknown) => api(path, { method: "PATCH", body: JSON.stringify(body) }, adminCookie);
  const setup = await maintenanceService(adminCookie, { types: ["Corrective"], cmCount: 3, label: "Life" });
  const recordId = setup.correctiveRecordId!;

  // The record has 3 empty tabs; only the first is open
  const fresh = (await api(`/api/maintenance/corrective/records/${recordId}`, {}, adminCookie)).json as {
    record: { quota: number; used: number; service: { id: number } };
    slots: Array<Slot<unknown>>;
  };
  assert.equal(fresh.record.quota, 3);
  assert.equal(fresh.record.used, 0);
  assert.equal(fresh.record.service.id, setup.serviceId);
  assert.deepEqual(fresh.slots.map((s) => [s.sequence, s.locked, s.item]), [[1, false, null], [2, true, null], [3, true, null]]);

  // Invalid subcategory is refused
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 1, { subcategory: "Account Lockout" }))).status, 400);
  // Tabs beyond the CM amount, or not yet unlocked, are refused
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 4))).status, 400, "beyond the CM amount");
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 2))).status, 400, "Corrective 2 waits for Corrective 1");

  // Default SLA target comes from priority (Critical = 4h); customer and service come from the record
  const before = Date.now();
  const created = await post("/api/maintenance/corrective", cmTicket(recordId, 1, { title: "Lifecycle test", severity: "Critical" }));
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const ticket = (created.json as { item: { id: number; dueDate: string; category: string; source: string; customerId: number; serviceNumberId: number; sequence: number } }).item;
  const hours = (new Date(ticket.dueDate).getTime() - before) / 3_600_000;
  assert.ok(hours > 3.9 && hours < 4.1, `Critical SLA should be ~4h, got ${hours}`);
  assert.equal(ticket.category, "Network");
  assert.equal(ticket.source, "Phone");
  assert.equal(ticket.customerId, setup.customerId);
  assert.equal(ticket.serviceNumberId, setup.serviceId);
  assert.equal(ticket.sequence, 1);
  const id = ticket.id;
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 1))).status, 409, "a tab holds one ticket");
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 2))).status, 400, "still locked while Corrective 1 is open");

  // Past SLA target → breach alert is recorded once
  assert.equal((await patch(`/api/maintenance/corrective/${id}`, { dueDate: new Date(Date.now() - 60_000).toISOString() })).status, 200);
  const run = await post("/api/events/process", {});
  assert.equal(run.status, 200);
  assert.ok((run.json as { sla: { breached: number } }).sla.breached >= 1);
  const run2 = await post("/api/events/process", {});
  assert.equal((run2.json as { sla: { breached: number } }).sla.breached, 0, "breach alert must not repeat");

  // Close is only allowed after resolve
  assert.equal((await post(`/api/maintenance/corrective/${id}/close`, {})).status, 400);
  const resolved = await post(`/api/maintenance/corrective/${id}/resolve`, { resolutionDetail: "Replaced the SFP module", notifyCustomer: true });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.json));

  // Corrective 1 resolved → Corrective 2 opens
  const second = await post("/api/maintenance/corrective", cmTicket(recordId, 2, { title: "Second incident" }));
  assert.equal(second.status, 201, JSON.stringify(second.json));
  const secondId = (second.json as { item: { id: number } }).item.id;

  // A Resolved ticket can be reopened (a reason is required)
  assert.equal((await post(`/api/maintenance/corrective/${id}/reopen`, { reason: "" })).status, 400);
  const reopened = await post(`/api/maintenance/corrective/${id}/reopen`, { reason: "Link dropped again" });
  assert.equal(reopened.status, 200);
  const item = (reopened.json as { item: { status: string; reopenCount: number; closedAt: string | null } }).item;
  assert.equal(item.status, "Diagnosing");
  assert.equal(item.reopenCount, 1);
  assert.equal(item.closedAt, null);

  // Reopening Corrective 1 locks Corrective 2 again until 1 is finished
  assert.equal((await patch(`/api/maintenance/corrective/${secondId}`, { title: "Edit while locked" })).status, 400);
  assert.equal((await post(`/api/maintenance/corrective/${secondId}/resolve`, { resolutionDetail: "Should be refused" })).status, 400);
  const locked = (await api(`/api/maintenance/corrective/records/${recordId}`, {}, adminCookie)).json as { record: { used: number; current: { id: number } }; slots: Array<Slot<unknown>> };
  assert.deepEqual(locked.slots.map((s) => s.locked), [false, true, true]);
  assert.equal(locked.record.used, 2);
  assert.equal(locked.record.current.id, id, "the open ticket being worked on is Corrective 1");
  assert.equal((await post(`/api/maintenance/corrective/${id}/resolve`, { resolutionDetail: "Replaced the patch cord" })).status, 200);
  assert.equal((await patch(`/api/maintenance/corrective/${secondId}`, { title: "Edit once unlocked" })).status, 200);

  // Closing is final: no edits, Update Ticket, reopen, report changes or delete afterwards
  const closed = await post(`/api/maintenance/corrective/${id}/close`, { note: "Customer confirmed" });
  assert.equal(closed.status, 200);
  assert.equal((closed.json as { item: { status: string } }).item.status, "Closed");
  const refusedAsClosed = (r: { status: number; json: unknown }, what: string) => {
    assert.equal(r.status, 400, `closed: ${what} → ${JSON.stringify(r.json)}`);
    assert.match((r.json as { error: string }).error, /is closed/, what);
  };
  refusedAsClosed(await patch(`/api/maintenance/corrective/${id}`, { title: "Edit after close" }), "edit");
  refusedAsClosed(await post(`/api/maintenance/corrective/${id}/reopen`, { reason: "Try again" }), "reopen");
  refusedAsClosed(await post(`/api/maintenance/corrective/${id}/tickets`, { ticketsUsed: 1, ticketsReason: "Back to a single ticket" }), "Update Ticket");
  refusedAsClosed(
    await api(`/api/maintenance/corrective/${id}/report`, { method: "PUT", body: JSON.stringify({ data: { fields: {}, images: {}, tables: {} } }) }, adminCookie),
    "report draft"
  );
  const closedReport = (await api(`/api/maintenance/corrective/${id}/report`, {}, adminCookie)).json as { editable: boolean };
  assert.equal(closedReport.editable, false);

  const history = await api(`/api/activities?entityType=corrective&entityId=${id}`, {}, adminCookie);
  const cats = (history.json as { items: Array<{ category: string; subject: string }> }).items;
  for (const expected of ["SLA Breach", "Resolution", "Closed", "Reopened"]) {
    assert.ok(cats.some((a) => a.category === expected), `missing activity ${expected}`);
  }
  assert.ok(cats.some((a) => a.subject.startsWith("Your incident")), "customer resolution email should be logged");

  // The CM amount can't drop below the tickets already logged
  assert.equal((await patch(`/api/services/${setup.serviceId}`, { cmCount: 1 })).status, 400);
  assert.equal((await patch(`/api/services/${setup.serviceId}`, { cmCount: 0 })).status, 400, "Corrective ticked needs at least 1");
  assert.equal((await patch(`/api/services/${setup.serviceId}`, { cmCount: 5 })).status, 200);
  const grown = (await api(`/api/maintenance/corrective/records/${recordId}`, {}, adminCookie)).json as { slots: unknown[] };
  assert.equal(grown.slots.length, 5, "raising the CM amount adds tabs");

  // Tickets are deleted from the last one back; a closed one stays
  assert.equal((await api(`/api/maintenance/corrective/${secondId}`, { method: "DELETE" }, adminCookie)).status, 200);
  const closedDelete = await api(`/api/maintenance/corrective/${id}`, { method: "DELETE" }, adminCookie);
  assert.equal(closedDelete.status, 400);
  assert.match((closedDelete.json as { error: string }).error, /closed/);
  await dropMaintenanceService(adminCookie, setup);
});

test("Corrective: one problem uses several CM tickets; CM report → Confirm → PDF, resolve, download", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, adminCookie);
  const put = (path: string, body: unknown) => api(path, { method: "PUT", body: JSON.stringify(body) }, adminCookie);
  const patch = (path: string, body: unknown) => api(path, { method: "PATCH", body: JSON.stringify(body) }, adminCookie);
  const setup = await maintenanceService(adminCookie, { types: ["Corrective"], cmCount: 4, label: "Report" });
  const recordId = setup.correctiveRecordId!;
  type Ticket = { id: number; ticketCode: string; status: string; sequence: number; ticketsUsed: number; ticketsReason: string; report?: { confirmedAt: string | null; pdfFileName: string | null } | null };
  const detail = async () =>
    (await api(`/api/maintenance/corrective/records/${recordId}`, {}, adminCookie)).json as {
      record: { used: number; done: number };
      slots: Array<Slot<Ticket>>;
    };

  // How many tickets a problem uses: within the CM amount, and a reason is required
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 1, { ticketsUsed: 5 }))).status, 400, "more than the CM amount");
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 1, { ticketsUsed: 2, ticketsReason: "" }))).status, 400, "reason required");
  const created = await post(
    "/api/maintenance/corrective",
    cmTicket(recordId, 1, { title: "Core switch and branch router down", ticketsUsed: 2, ticketsReason: "Two sites need separate on-site repairs", rootCause: "Power surge" })
  );
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const ticket = (created.json as { item: Ticket }).item;
  assert.equal(ticket.ticketsUsed, 2);

  // Corrective 1 and 2 show the same ticket (2 is open with it); Corrective 3 waits for it
  let d = await detail();
  assert.deepEqual(
    d.slots.map((s) => [s.sequence, s.item?.id ?? null, s.part, s.locked]),
    [[1, ticket.id, 1, false], [2, ticket.id, 2, false], [3, null, 1, true], [4, null, 1, true]]
  );
  assert.equal(d.record.used, 2, "the problem uses 2 of the 4 CM tickets");
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 2))).status, 409, "Corrective 2 is used by the first ticket");
  assert.equal((await post("/api/maintenance/corrective", cmTicket(recordId, 3))).status, 400, "Corrective 3 is locked until it is resolved");
  assert.equal((await patch(`/api/services/${setup.serviceId}`, { cmCount: 1 })).status, 400, "CM amount can't drop below the tickets used");

  // ---- CM report: the editor frame, a pre-filled start, drafts, and Confirm ----
  const template = await api("/api/maintenance/corrective/report-template", {}, adminCookie);
  assert.equal(template.status, 200);
  assert.match(template.res.headers.get("content-type") ?? "", /text\/html/);
  assert.match(template.text, /CMReport/);
  assert.equal((await fetch(`${BASE_URL}/corrective/${recordId}/report/${ticket.id}`)).status, 200, "report page");

  const opened = await api(`/api/maintenance/corrective/${ticket.id}/report`, {}, adminCookie);
  assert.equal(opened.status, 200, JSON.stringify(opened.json));
  const info = opened.json as {
    data: unknown;
    editable: boolean;
    prefill: { fields: Record<string, string>; images: Record<string, string>; tables: { timeline: unknown[] } };
    ticket: { ticketsUsed: number };
  };
  assert.equal(info.data, null, "no draft yet");
  assert.equal(info.editable, true);
  assert.equal(info.ticket.ticketsUsed, 2);
  assert.equal(info.prefill.fields.ticket, ticket.ticketCode);
  assert.equal(info.prefill.fields.severity, "P2", "High priority → High (P2)");
  assert.equal(info.prefill.fields.rootCause, "Power surge");
  assert.match(info.prefill.fields.customer, /Report Cust/);
  assert.equal(info.prefill.tables.timeline.length, 4);
  assert.match(info.prefill.images.logoVendor ?? "", /^data:image\/png;base64,/, "the Virtus logo is filled in");
  assert.equal(info.prefill.images.logoCustomer, LOGO, "the customer's logo comes from the customer");
  assert.equal((await api(`/api/maintenance/corrective/${ticket.id}/report/pdf`, {}, adminCookie)).status, 404, "no PDF before Confirm");

  // A draft is saved as-is; Confirm refuses while parts are empty or still template hints
  const draft = { fields: { ...info.prefill.fields }, images: {}, tables: info.prefill.tables };
  const saved = await put(`/api/maintenance/corrective/${ticket.id}/report`, { data: draft });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal((saved.json as { meta: { confirmedAt: string | null } }).meta.confirmedAt, null);
  assert.equal((await put(`/api/maintenance/corrective/${ticket.id}/report`, { data: { ...draft, images: { logoCustomer: "data:text/html;base64,PGI+" } } })).status, 400, "pictures must be PNG / JPEG");
  const incomplete = await post(`/api/maintenance/corrective/${ticket.id}/report/confirm`, { data: draft });
  assert.equal(incomplete.status, 400);
  const problems = (incomplete.json as { details: { problems: Array<{ label: string; target: { kind: string; key?: string } }> } }).details.problems;
  assert.ok(problems.some((p) => p.target.kind === "field" && p.target.key === "components"), "1.1 Komponen still empty");
  assert.equal((await detail()).slots[0].item?.status, "Reported", "nothing resolved yet");

  // Complete report → PDF stored, ticket resolved with the report's root cause and actions
  const confirmed = await post(`/api/maintenance/corrective/${ticket.id}/report/confirm`, { data: sampleReport(), notifyCustomer: true });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));
  const result = confirmed.json as { item: { status: string; resolutionDetail: string }; pages: number; resolved: boolean; meta: { confirmedAt: string; pdfFileName: string } };
  assert.equal(result.resolved, true);
  assert.equal(result.item.status, "Resolved");
  assert.match(result.item.resolutionDetail, /^Root cause: Partisi \/var/);
  assert.equal(result.meta.pdfFileName, `CM-Report-${ticket.ticketCode}.pdf`);
  assert.ok(result.pages >= 9, `pages: ${result.pages}`);

  const pdf = await fetch(`${BASE_URL}/api/maintenance/corrective/${ticket.id}/report/pdf`, { headers: { cookie: adminCookie } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match(pdf.headers.get("content-disposition") ?? "", new RegExp(`^attachment; filename="CM-Report-${ticket.ticketCode}\\.pdf"`));
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 8).toString("latin1"), "%PDF-1.4");
  assert.match(bytes.subarray(-6).toString("latin1"), /%%EOF\n$/);

  // The record lists the finished ticket with its report; Corrective 3 opens
  d = await detail();
  assert.equal(d.slots[0].item?.report?.pdfFileName, `CM-Report-${ticket.ticketCode}.pdf`);
  assert.deepEqual(d.slots.map((s) => s.locked), [false, false, false, true]);
  assert.equal(d.record.done, 2);
  const history = (await api(`/api/activities?entityType=corrective&entityId=${ticket.id}`, {}, adminCookie)).json as { items: Array<{ category: string; subject: string; body: string }> };
  assert.ok(history.items.some((a) => a.category === "CM Report"), "report confirmation is in the history");
  assert.ok(
    history.items.some((a) => a.subject.startsWith("Your incident") && a.body.includes(`Attached: CM-Report-${ticket.ticketCode}.pdf`)),
    "the customer email carries the PDF"
  );

  // Confirming again (e.g. after a correction) regenerates the PDF; the ticket stays resolved
  const again = await post(`/api/maintenance/corrective/${ticket.id}/report/confirm`, { data: sampleReport() });
  assert.equal(again.status, 200);
  assert.equal((again.json as { resolved: boolean }).resolved, false);

  // Viewers can download but not edit
  const viewer = await createTempUser(adminCookie, "viewer");
  const viewerCookie = await loginAs(viewer.email, viewer.password);
  assert.equal((await api(`/api/maintenance/corrective/${ticket.id}/report/pdf`, {}, viewerCookie)).status, 200);
  assert.equal(((await api(`/api/maintenance/corrective/${ticket.id}/report`, {}, viewerCookie)).json as { editable: boolean }).editable, false);
  assert.equal((await api(`/api/maintenance/corrective/${ticket.id}/report`, { method: "PUT", body: JSON.stringify({ data: draft }) }, viewerCookie)).status, 403);
  assert.equal((await api(`/api/users/${viewer.id}`, { method: "DELETE" }, adminCookie)).status, 200);

  // The next problem uses the remaining tickets; the report of a deleted ticket comes back with it
  const third = await post("/api/maintenance/corrective", cmTicket(recordId, 3, { ticketsUsed: 2, ticketsReason: "Needs a second visit for the spare part" }));
  assert.equal(third.status, 201, JSON.stringify(third.json));
  const thirdId = (third.json as { item: { id: number } }).item.id;
  assert.equal((await api(`/api/maintenance/corrective/${thirdId}`, { method: "DELETE" }, adminCookie)).status, 200);
  assert.equal((await api(`/api/maintenance/corrective/${ticket.id}`, { method: "DELETE" }, adminCookie)).status, 200);
  assert.equal((await api(`/api/maintenance/corrective/${ticket.id}/report/pdf`, {}, adminCookie)).status, 404, "binned with the ticket");
  const bin = (await api("/api/recycle-bin", {}, adminCookie)).json as { items: Array<{ id: number; module: string; entityId: number; includes: string | null }> };
  const entry = bin.items.find((e) => e.module === "corrective" && e.entityId === ticket.id);
  assert.ok(entry);
  assert.match(entry.includes ?? "", /CM report/);
  assert.equal((await post(`/api/recycle-bin/${entry.id}/restore`, {})).status, 200);
  const restored = await fetch(`${BASE_URL}/api/maintenance/corrective/${ticket.id}/report/pdf`, { headers: { cookie: adminCookie } });
  assert.equal(restored.status, 200);
  assert.deepEqual(Buffer.from(await restored.arrayBuffer()).subarray(0, 8).toString("latin1"), "%PDF-1.4");
  await dropMaintenanceService(adminCookie, setup);
});

test("Preventive: visits planned over the contract, unlock in order, current-visit alerts, PM amount changes", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, adminCookie);
  const patch = (path: string, body: unknown) => api(path, { method: "PATCH", body: JSON.stringify(body) }, adminCookie);
  type Visit = { id: number; planCode: string; scheduledDate: string; status: string; sequence: number; recordId: number };
  const detailOf = async (recordId: number) =>
    (await api(`/api/maintenance/preventive/records/${recordId}`, {}, adminCookie)).json as { record: { quota: number; done: number }; slots: Array<Slot<Visit>> };

  const setup = await maintenanceService(adminCookie, { types: ["Preventive"], pmCount: 3, startDays: -10, endDays: 355, label: "Pm" });
  const recordId = setup.preventiveRecordId!;
  assert.ok(recordId);

  // Visits are created by the service, not by hand
  assert.equal((await post("/api/maintenance/preventive", { title: "Manual", description: "x", scheduledDate: new Date().toISOString() })).status, 405);

  // 3 visits spread over the rest of the contract, in order, only the first one open
  const planned = await detailOf(recordId);
  assert.equal(planned.record.quota, 3);
  assert.deepEqual(planned.slots.map((s) => [s.sequence, s.locked]), [[1, false], [2, true], [3, true]]);
  const dates = planned.slots.map((s) => new Date(s.item!.scheduledDate).getTime());
  assert.ok(dates[0] > Date.now() && dates[0] < dates[1] && dates[1] < dates[2], "future dates, in order");
  assert.ok(dates[2] < new Date(`${dayOffset(355)}T00:00:00Z`).getTime(), "before the contract ends");
  const [v1, v2, v3] = planned.slots.map((s) => s.item!);

  // Type check still applies; locked visits can't be edited
  assert.equal((await patch(`/api/maintenance/preventive/${v1.id}`, { category: "Security", subcategory: "UPS" })).status, 400);
  assert.equal((await patch(`/api/maintenance/preventive/${v2.id}`, { title: "Too early" })).status, 400, "Preventive 2 waits for 1");

  // Overdue alert for the current visit; a second record's visit due in 12h gets its reminder
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  assert.equal((await patch(`/api/maintenance/preventive/${v1.id}`, { scheduledDate: twoDaysAgo.toISOString(), checklist: [{ id: "a", label: "Back up config", done: true }, { id: "b", label: "Check HA", done: false }] })).status, 200);
  const other = await maintenanceService(adminCookie, { types: ["Preventive"], pmCount: 1, label: "Pmsoon" });
  const otherVisit = (await detailOf(other.preventiveRecordId!)).slots[0].item!;
  assert.equal((await patch(`/api/maintenance/preventive/${otherVisit.id}`, { scheduledDate: new Date(Date.now() + 12 * 3_600_000).toISOString() })).status, 200);
  const run = await post("/api/events/process", {});
  const pm = (run.json as { pm: { reminded: number; overdue: number } }).pm;
  assert.ok(pm.overdue >= 1 && pm.reminded >= 1, JSON.stringify(pm));
  const again = (await post("/api/events/process", {})).json as { pm: { reminded: number; overdue: number } };
  assert.deepEqual(again.pm, { reminded: 0, overdue: 0 }, "PM alerts must not repeat");

  // The bell lists the overdue visit and opens its record page
  const bell = (await api("/api/notifications", {}, adminCookie)).json as { items: Array<{ module: string; recordId: number; path: string }> };
  const pmAlert = bell.items.find((n) => n.module === "preventive" && n.recordId === v1.id);
  assert.equal(pmAlert?.path, `/preventive/${recordId}`);
  assert.ok(!bell.items.some((n) => n.recordId === v2.id || n.recordId === v3.id), "later visits wait their turn");

  // "Completed" only through Complete; completing opens the next visit (no extra visit is created)
  assert.equal((await patch(`/api/maintenance/preventive/${v1.id}`, { status: "Completed" })).status, 400);
  const done = await post(`/api/maintenance/preventive/${v1.id}/complete`, { completionNotes: "HA verified, config backed up", scheduleNext: true });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal((done.json as { item: { status: string }; next: unknown }).item.status, "Completed");
  assert.equal((done.json as { next: unknown }).next, null, "visits are planned up front");
  const afterDone = await detailOf(recordId);
  assert.equal(afterDone.slots.length, 3);
  assert.equal(afterDone.record.done, 1);
  assert.deepEqual(afterDone.slots.map((s) => s.locked), [false, false, true]);
  assert.equal((await patch(`/api/maintenance/preventive/${v2.id}`, { title: "Preventive 2 — firewall" })).status, 200);
  assert.equal((await post(`/api/maintenance/preventive/${v1.id}/reopen`, { reason: "should not exist" })).status, 404);

  const history = await api(`/api/activities?entityType=preventive&entityId=${v1.id}`, {}, adminCookie);
  const cats = (history.json as { items: Array<{ category: string }> }).items.map((a) => a.category);
  for (const expectedCat of ["Visit Scheduled", "Overdue", "Completed"]) {
    assert.ok(cats.includes(expectedCat), `missing ${expectedCat}: ${cats.join(", ")}`);
  }

  // Visits follow the PM amount: raising it adds visits, lowering it removes untouched ones
  assert.equal((await api(`/api/maintenance/preventive/${v3.id}`, { method: "DELETE" }, adminCookie)).status, 400);
  const raised = await patch(`/api/services/${setup.serviceId}`, { pmCount: 5 });
  assert.equal(raised.status, 200, JSON.stringify(raised.json));
  assert.ok((raised.json as { assigned: Array<{ menu: string }> }).assigned.some((a) => a.menu === "Preventive"));
  const five = await detailOf(recordId);
  assert.equal(five.slots.length, 5);
  assert.ok(five.slots.every((s) => s.item), "visits 4 and 5 are planned");
  assert.equal((await patch(`/api/maintenance/preventive/${v2.id}`, { status: "In Progress" })).status, 200);
  assert.equal((await patch(`/api/services/${setup.serviceId}`, { pmCount: 1 })).status, 400, "Preventive 2 is under way");
  const lowered = await patch(`/api/services/${setup.serviceId}`, { pmCount: 2 });
  assert.equal(lowered.status, 200, JSON.stringify(lowered.json));
  assert.equal((await detailOf(recordId)).slots.length, 2, "visits 3–5 were removed");
  assert.equal((await patch(`/api/services/${setup.serviceId}`, { pmCount: 0 })).status, 400, "Preventive ticked needs at least 1");

  await dropMaintenanceService(adminCookie, setup);
  await dropMaintenanceService(adminCookie, other);
});

test("Implementations: blocker alert, reminder & late alert, Go-Live with handover", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, adminCookie);
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  const late = await post("/api/implementations", {
    title: "Late SD-WAN rollout",
    description: "Automated test",
    projectType: "Network Deployment",
    targetGoLive: day(-3),
    milestones: [
      { id: "m1", title: "Design", completed: true },
      { id: "m2", title: "Cut-over", completed: false },
    ],
  });
  assert.equal(late.status, 201, JSON.stringify(late.json));
  const lateId = (late.json as { item: { id: number } }).item.id;
  const soon = await post("/api/implementations", { title: "Firewall rollout", description: "Automated test", targetGoLive: day(5) });
  const soonId = (soon.json as { item: { id: number } }).item.id;

  // Go-Live only through the action
  const viaForm = await api(`/api/implementations/${lateId}`, { method: "PATCH", body: JSON.stringify({ status: "Go-Live" }) }, adminCookie);
  assert.equal(viaForm.status, 400);

  // Raising a blocker is recorded and announced
  const blocked = await api(`/api/implementations/${lateId}`, { method: "PATCH", body: JSON.stringify({ blockers: "Waiting for ISP circuit" }) }, adminCookie);
  assert.equal(blocked.status, 200);

  const run = (await post("/api/events/process", {})).json as { implementation: { reminded: number; overdue: number } };
  assert.ok(run.implementation.overdue >= 1 && run.implementation.reminded >= 1, JSON.stringify(run.implementation));
  const again = (await post("/api/events/process", {})).json as { implementation: { reminded: number; overdue: number } };
  assert.deepEqual(again.implementation, { reminded: 0, overdue: 0 });

  const live = await post(`/api/implementations/${lateId}/go-live`, { handoverNotes: "Cut-over done, NOC monitoring added" });
  assert.equal(live.status, 200, JSON.stringify(live.json));
  const item = (live.json as { item: { status: string; progressPct: number; blockers: string | null; milestones: Array<{ completed: boolean }> } }).item;
  assert.equal(item.status, "Go-Live");
  assert.equal(item.progressPct, 100);
  assert.equal(item.blockers, null);
  assert.ok(item.milestones.every((m) => m.completed));
  assert.equal((await post(`/api/implementations/${lateId}/go-live`, { handoverNotes: "again please" })).status, 400);

  const history = await api(`/api/activities?entityType=implementation&entityId=${lateId}`, {}, adminCookie);
  const cats = (history.json as { items: Array<{ category: string }> }).items.map((a) => a.category);
  for (const c of ["Project Created", "Blocker Raised", "Overdue", "Go-Live"]) assert.ok(cats.includes(c), `missing ${c}: ${cats.join(", ")}`);

  for (const id of [lateId, soonId]) assert.equal((await api(`/api/implementations/${id}`, { method: "DELETE" }, adminCookie)).status, 200);
});

test("POC: decision guard, review alerts, extend, approve → pipeline deal", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, adminCookie);
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  const poc = await post("/api/poc", { title: "EDR trial", description: "Automated test", successCriteria: "Detect 95% of test samples", targetReviewDate: day(-2) });
  assert.equal(poc.status, 201, JSON.stringify(poc.json));
  const id = (poc.json as { item: { id: number } }).item.id;

  // Outcome / approval only through Decide
  assert.equal((await api(`/api/poc/${id}`, { method: "PATCH", body: JSON.stringify({ status: "Approved" }) }, adminCookie)).status, 400);
  assert.equal((await api(`/api/poc/${id}`, { method: "PATCH", body: JSON.stringify({ outcome: "Success" }) }, adminCookie)).status, 400);

  const run = (await post("/api/events/process", {})).json as { poc: { overdue: number } };
  assert.ok(run.poc.overdue >= 1);

  // Extend requires a new date and re-arms the alerts
  assert.equal((await post(`/api/poc/${id}/decide`, { outcome: "Extended", evaluationScore: 60, decisionNotes: "Need more samples" })).status, 400);
  const ext = await post(`/api/poc/${id}/decide`, { outcome: "Extended", evaluationScore: 60, decisionNotes: "Need more samples", newReviewDate: day(10) });
  assert.equal(ext.status, 200, JSON.stringify(ext.json));
  const extItem = (ext.json as { item: { outcome: string; extendedCount: number; overdueNotifiedAt: string | null } }).item;
  assert.equal(extItem.outcome, "Extended");
  assert.equal(extItem.extendedCount, 1);
  assert.equal(extItem.overdueNotifiedAt, null);

  const ok = await post(`/api/poc/${id}/decide`, { outcome: "Success", evaluationScore: 96, decisionNotes: "All criteria met", createDeal: true, dealValueIdr: 250_000_000 });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const { item, deal } = ok.json as { item: { status: string; outcome: string }; deal: { id: number; dealCode: string } };
  assert.equal(item.status, "Approved");
  assert.equal(item.outcome, "Success");
  assert.ok(deal?.dealCode.startsWith("PIP-"));
  assert.equal((await post(`/api/poc/${id}/decide`, { outcome: "Dropped", evaluationScore: 0, decisionNotes: "too late" })).status, 400);

  const history = await api(`/api/activities?entityType=poc&entityId=${id}`, {}, adminCookie);
  const cats = (history.json as { items: Array<{ category: string }> }).items.map((a) => a.category);
  for (const c of ["POC Created", "Overdue", "Decision: Extended", "Decision: Success", "Pipeline Deal"]) assert.ok(cats.includes(c), `missing ${c}: ${cats.join(", ")}`);

  assert.equal((await api(`/api/pipeline/${deal.id}`, { method: "DELETE" }, adminCookie)).status, 200);
  assert.equal((await api(`/api/poc/${id}`, { method: "DELETE" }, adminCookie)).status, 200);
});

test("Service numbers: price breakdown, Service Type creates the records, status follows the End Date", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const call = (path: string, method: string, body?: unknown) =>
    api(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, adminCookie);
  const post = (path: string, body: unknown) => call(path, "POST", body);
  const stamp = Date.now();

  const partner = await post("/api/partners", { name: `Svc Partner ${stamp}`, partnerType: "Vendor / Principal", specialization: "SD-WAN", contactName: "Pat Partner", contactEmail: "p@svc.example" });
  const customer = await post("/api/customers", { name: `Svc Customer ${stamp}`, industry: "Telecom", contactName: "Cam Customer", contactEmail: "c@svc.example", logo: LOGO });
  const product = await post("/api/products", { name: `Svc Product ${stamp}`, description: "Managed SD-WAN" });
  const partnerId = (partner.json as { item: { id: number } }).item.id;
  const customerId = (customer.json as { item: { id: number } }).item.id;
  const productId = (product.json as { item: { id: number } }).item.id;
  const me = ((await api("/api/auth/me", {}, adminCookie)).json as { user: { id: number } }).user.id;

  type Saved = {
    item: { id: number; status: string; serviceTypes: string[]; serviceNumber: string; priceIdr: number; installPriceIdr: number; pmPriceIdr: number; pmCount: number; cmPriceIdr: number; cmCount: number };
    assigned: Array<{ menu: string; code: string }>;
    notes: string[];
  };
  type RecordRow = { id: number; recordCode: string; serviceNumberId: number; quota: number; used: number; service: { picUserId: number | null } };
  const base = { title: "SD-WAN Jakarta", customerId, partnerId, productId, picUserId: me };
  const prices = { installPriceIdr: 10_000_000, pmPriceIdr: 3_000_000, pmCount: 4, cmPriceIdr: 2_000_000, cmCount: 4 };
  const recordsOf = async (kind: string, serviceId: number) =>
    ((await api(`/api/maintenance/${kind}/records`, {}, adminCookie)).json as { items: RecordRow[] }).items.filter((r) => r.serviceNumberId === serviceId);

  // ---- Installation + Maintenance (Preventive + Corrective), starting in 60 days ----
  const startIn60 = dayOffset(60);
  const full = await post("/api/services", {
    ...base,
    ...prices,
    serviceNumber: `srv-types-${stamp}`,
    pid: "PID-100",
    serviceTypes: ["Corrective", "Installation", "Preventive"], // order does not matter
    startDate: startIn60,
    endDate: dayOffset(425),
    priceIdr: 1, // ignored: the total is calculated
    status: "Suspended", // ignored: status is automatic
    category: "Managed Network", // removed field: ignored
  });
  assert.equal(full.status, 201, JSON.stringify(full.json));
  const fullSaved = full.json as Saved;
  const fullId = fullSaved.item.id;
  assert.equal(fullSaved.item.serviceNumber, `SRV-TYPES-${stamp}`);
  assert.deepEqual(fullSaved.item.serviceTypes, ["Installation", "Preventive", "Corrective"]);
  assert.equal(fullSaved.item.status, "Active", "a new service starts Active whatever the client sent");
  assert.equal(fullSaved.item.priceIdr, 15_000_000, "Total = Installation 10 M + Maintenance (PM 3 M + CM 2 M)");
  assert.deepEqual(fullSaved.assigned.map((a) => a.menu).sort(), ["Corrective", "Implementation", "Preventive"]);

  const implList = (await api("/api/implementations", {}, adminCookie)).json as { items: Array<Record<string, unknown>> };
  const project = implList.items.find((p) => p.serviceNumberId === fullId);
  assert.ok(project, "an Implementation project was added for the Installation type");
  assert.equal(project.projectCode, fullSaved.assigned.find((a) => a.menu === "Implementation")?.code);
  assert.equal(project.status, "Kickoff");
  assert.equal(project.customerId, customerId);
  assert.equal(project.partnerId, partnerId);
  assert.equal(project.productId, productId);
  assert.equal(project.leadUserId, me);
  assert.match(String(project.title), /^Installation — SD-WAN Jakarta$/);
  assert.equal(String(project.targetGoLive).slice(0, 10), startIn60, "go-live target is the service start date");
  assert.equal((project.milestones as unknown[]).length, 5);

  // Preventive record: 4 visits spread between the Start and End Date, for the PIC
  const [pmRecord] = await recordsOf("preventive", fullId);
  assert.ok(pmRecord, "a Preventive record was created");
  assert.ok(fullSaved.assigned.find((a) => a.menu === "Preventive")?.code.startsWith(pmRecord.recordCode));
  assert.equal(pmRecord.quota, 4);
  assert.equal(pmRecord.service.picUserId, me);
  assert.equal("assigneeId" in pmRecord, false, "a record no longer has its own default engineer");
  const pmDetail = (await api(`/api/maintenance/preventive/records/${pmRecord.id}`, {}, adminCookie)).json as {
    slots: Array<Slot<{ scheduledDate: string; assigneeId: number; customerId: number; status: string }>>;
  };
  assert.equal(pmDetail.slots.length, 4);
  const visitDates = pmDetail.slots.map((s) => new Date(s.item!.scheduledDate).getTime());
  assert.ok(visitDates[0] > new Date(`${startIn60}T00:00:00Z`).getTime(), "first visit after the service starts");
  assert.ok(visitDates.every((d, i) => i === 0 || d > visitDates[i - 1]), "visits in order");
  assert.ok(visitDates[3] < new Date(`${dayOffset(425)}T00:00:00Z`).getTime(), "last visit before the contract ends");
  assert.ok(pmDetail.slots.every((s) => s.item!.assigneeId === me && s.item!.customerId === customerId && s.item!.status === "Scheduled"));

  // Corrective record: 4 empty tabs, no ticket invented
  const [cmRecord] = await recordsOf("corrective", fullId);
  assert.ok(cmRecord, "a Corrective record was created");
  assert.equal(cmRecord.quota, 4);
  assert.equal(cmRecord.used, 0);
  const cmList = (await api("/api/maintenance/corrective", {}, adminCookie)).json as { items: Array<Record<string, unknown>> };
  assert.ok(!cmList.items.some((t) => t.serviceNumberId === fullId), "no Corrective ticket is invented for the service");

  // General Info is information only: nothing to save there any more
  assert.equal((await call(`/api/maintenance/corrective/records/${cmRecord.id}`, "PATCH", { notes: "Access via NOC desk" })).status, 405);
  assert.equal((await call(`/api/maintenance/preventive/records/${pmRecord.id}`, "PATCH", { notes: "Access via NOC desk" })).status, 405);

  // Saving again changes nothing: only newly ticked types are assigned, and never twice
  const again = await call(`/api/services/${fullId}`, "PATCH", { title: "SD-WAN Jakarta (renamed)", serviceTypes: ["Installation", "Preventive", "Corrective"] });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.deepEqual((again.json as Saved).assigned, []);
  const implAfter = (await api("/api/implementations", {}, adminCookie)).json as { items: Array<{ serviceNumberId: number | null }> };
  assert.equal(implAfter.items.filter((p) => p.serviceNumberId === fullId).length, 1);
  assert.equal((await recordsOf("preventive", fullId)).length, 1);
  assert.equal((await recordsOf("corrective", fullId)).length, 1);

  // Lookups carry the types
  const lookups = (await api("/api/lookups", {}, adminCookie)).json as { services: Array<{ id: number; serviceTypes: string[] }> };
  assert.deepEqual(lookups.services.find((s) => s.id === fullId)?.serviceTypes, ["Installation", "Preventive", "Corrective"]);

  // ---- Corrective only: just the Corrective record; ticking Installation later adds the project ----
  const corrOnly = await post("/api/services", { ...base, ...prices, serviceNumber: `SRV-CM-${stamp}`, serviceTypes: ["Corrective"], startDate: dayOffset(-10), endDate: dayOffset(400) });
  assert.equal(corrOnly.status, 201, JSON.stringify(corrOnly.json));
  const corrSaved = corrOnly.json as Saved;
  const corrId = corrSaved.item.id;
  assert.deepEqual(corrSaved.assigned.map((a) => a.menu), ["Corrective"]);
  assert.deepEqual(
    [corrSaved.item.installPriceIdr, corrSaved.item.pmPriceIdr, corrSaved.item.pmCount, corrSaved.item.priceIdr],
    [0, 0, 0, 2_000_000],
    "parts of unticked types are cleared; total = CM price"
  );
  const added = await call(`/api/services/${corrId}`, "PATCH", { serviceTypes: ["Installation", "Corrective"], installPriceIdr: 5_000_000 });
  assert.deepEqual((added.json as Saved).assigned.map((a) => a.menu), ["Implementation"]);
  assert.equal((added.json as Saved).item.priceIdr, 7_000_000);
  // an already-running service has no go-live target until the lead sets one
  const implNow = (await api("/api/implementations", {}, adminCookie)).json as { items: Array<{ serviceNumberId: number | null; targetGoLive: string | null }> };
  assert.equal(implNow.items.find((p) => p.serviceNumberId === corrId)?.targetGoLive, null);

  // ---- Corrective tickets only live in a Corrective record ----
  const instOnly = await post("/api/services", { ...base, ...prices, serviceNumber: `SRV-INST-${stamp}`, serviceTypes: ["Installation"], startDate: dayOffset(-10), endDate: dayOffset(400) });
  const instId = (instOnly.json as Saved).item.id;
  assert.equal((await recordsOf("corrective", instId)).length, 0, "no Corrective record without the Corrective type");
  const refused = await post("/api/maintenance/corrective", cmTicket(pmRecord.id, 1));
  assert.equal(refused.status, 400, "a Preventive record can't take Corrective tickets");
  const accepted = await post("/api/maintenance/corrective", cmTicket(cmRecord.id, 1, { title: "Link down" }));
  assert.equal(accepted.status, 201, JSON.stringify(accepted.json));
  const ticketId = (accepted.json as { item: { id: number } }).item.id;
  // a service that later drops Corrective keeps its record and the tickets it already has
  assert.equal((await call(`/api/services/${fullId}`, "PATCH", { serviceTypes: ["Installation", "Preventive"] })).status, 200);
  assert.equal((await recordsOf("corrective", fullId)).length, 1);
  assert.equal((await call(`/api/maintenance/corrective/${ticketId}`, "PATCH", { title: "Link down (updated)" })).status, 200);

  // ---- Status follows the End Date; it can't be typed in ----
  const soon = await post("/api/services", { ...base, ...prices, serviceNumber: `SRV-SOON-${stamp}`, serviceTypes: ["Corrective"], startDate: dayOffset(-300), endDate: dayOffset(60) });
  assert.equal((soon.json as Saved).item.status, "Expiring Soon");
  const ended = await post("/api/services", { ...base, ...prices, serviceNumber: `SRV-ENDED-${stamp}`, serviceTypes: ["Installation", "Preventive"], startDate: dayOffset(-400), endDate: dayOffset(-5) });
  const endedSaved = ended.json as Saved;
  assert.equal(endedSaved.item.status, "Expired");
  assert.deepEqual(endedSaved.assigned, [], "an expired contract adds nothing to the menus");
  assert.ok(endedSaved.notes.some((n) => /expired/.test(n)));
  const listed = ((await api("/api/services", {}, adminCookie)).json as { items: Array<{ id: number; status: string }> }).items;
  assert.equal(listed.find((s) => s.id === (soon.json as Saved).item.id)?.status, "Expiring Soon");
  // extending the End Date brings the status back by itself
  const extended = await call(`/api/services/${(ended.json as Saved).item.id}`, "PATCH", { endDate: dayOffset(500), status: "Expired" });
  assert.equal((extended.json as Saved).item.status, "Active");
  const sweep = await post("/api/events/process", {});
  assert.equal(typeof (sweep.json as { services: { statusChanged: number } }).services.statusChanged, "number");

  // ---- Validation ----
  const valid = { ...base, serviceTypes: ["Corrective"], cmCount: 2, startDate: dayOffset(-1), endDate: dayOffset(400) };
  assert.equal((await post("/api/services", { ...valid, serviceNumber: `SRV-V1-${stamp}`, serviceTypes: [] })).status, 400, "a Service Type is required");
  assert.equal((await post("/api/services", { ...valid, serviceNumber: `SRV-V2-${stamp}`, serviceTypes: ["Maintenance"] })).status, 400, "Maintenance is stored as Preventive / Corrective");
  assert.equal((await post("/api/services", { ...valid, serviceNumber: `SRV-V5-${stamp}`, cmCount: 0 })).status, 400, "Corrective needs a CM amount");
  assert.equal((await post("/api/services", { ...valid, serviceNumber: `SRV-V6-${stamp}`, serviceTypes: ["Preventive"] })).status, 400, "Preventive needs a PM amount");
  assert.equal((await post("/api/services", { ...valid, serviceNumber: `SRV-V7-${stamp}`, cmCount: 61 })).status, 400, "amount has an upper bound");
  const dup = await post("/api/services", { ...valid, serviceNumber: `srv-types-${stamp}` });
  assert.equal(dup.status, 409);
  assert.equal((await post("/api/services", { ...valid, serviceNumber: `SRV-V3-${stamp}`, startDate: dayOffset(10), endDate: dayOffset(5) })).status, 400, "End Date before Start Date");
  assert.equal((await post("/api/services", { ...valid, serviceNumber: `SRV-V4-${stamp}`, endDate: "not a date" })).status, 400);
  // two saves of the same new number at once: one wins, the other gets the friendly 409 (not a 500)
  const racing = await Promise.all([1, 2].map(() => post("/api/services", { ...valid, serviceNumber: `SRV-RACE-${stamp}` })));
  assert.deepEqual(racing.map((r) => r.status).sort(), [201, 409], JSON.stringify(racing.map((r) => r.json)));
  const raceId = (racing.find((r) => r.status === 201)?.json as Saved).item.id;
  assert.equal((await recordsOf("corrective", raceId)).length, 1, "the losing save created no second record");

  // ---- Cleanup: deleting a service takes its records, tickets and visits to the Recycle Bin ----
  const created = [fullId, corrId, instId, raceId, (soon.json as Saved).item.id, (ended.json as Saved).item.id];
  const projects = ((await api("/api/implementations", {}, adminCookie)).json as { items: Array<{ id: number; serviceNumberId: number | null }> }).items.filter(
    (p) => p.serviceNumberId !== null && created.includes(p.serviceNumberId)
  );
  for (const p of projects) await call(`/api/implementations/${p.id}`, "DELETE");
  for (const id of created) assert.equal((await call(`/api/services/${id}`, "DELETE")).status, 200);
  const bin = (await api("/api/recycle-bin", {}, adminCookie)).json as { items: Array<{ module: string; entityId: number; includes: string | null }> };
  const fullEntry = bin.items.find((e) => e.module === "service" && e.entityId === fullId);
  assert.match(fullEntry?.includes ?? "", /maintenance record/, "the records went with the service");
  assert.equal((await recordsOf("corrective", fullId)).length, 0);
  await call(`/api/products/${productId}`, "DELETE");
  await call(`/api/customers/${customerId}`, "DELETE");
  await call(`/api/partners/${partnerId}`, "DELETE");
});

test("Corrective: Update Ticket changes how many CM tickets a problem uses", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, adminCookie);
  const setup = await maintenanceService(adminCookie, { types: ["Corrective"], cmCount: 5, label: "Update" });
  const recordId = setup.correctiveRecordId!;
  type Ticket = { id: number; ticketCode: string; sequence: number; ticketsUsed: number; ticketsReason: string };
  const detail = async () =>
    (await api(`/api/maintenance/corrective/records/${recordId}`, {}, adminCookie)).json as { record: { used: number }; slots: Array<Slot<Ticket>> };
  const update = (id: number, ticketsUsed: number, ticketsReason = "More sites turned out to be affected") =>
    post(`/api/maintenance/corrective/${id}/tickets`, { ticketsUsed, ticketsReason });

  const first = (await post("/api/maintenance/corrective", cmTicket(recordId, 1))).json as { item: Ticket };
  const id = first.item.id;

  // 1 → 3: CM 1–3 now belong to the ticket
  const up = await update(id, 3);
  assert.equal(up.status, 200, JSON.stringify(up.json));
  assert.equal((up.json as { item: Ticket }).item.ticketsUsed, 3);
  let d = await detail();
  assert.deepEqual(d.slots.map((s) => s.item?.id ?? null), [id, id, id, null, null]);
  assert.equal(d.record.used, 3);

  assert.equal((await update(id, 6)).status, 400, "more than the CM amount");
  assert.equal((await update(id, 2, "no")).status, 400, "a reason is required");
  assert.equal((await update(id, 0)).status, 400, "at least 1 ticket");

  // Fewer tickets while it is the last ticket: fine
  assert.equal((await update(id, 2)).status, 200);
  assert.equal((await detail()).record.used, 2);

  // Resolve it; the next problem goes on CM 3
  assert.equal(
    (await api(`/api/maintenance/corrective/${id}`, { method: "PATCH", body: JSON.stringify({ status: "Resolved", resolutionDetail: "Fixed both sites" }) }, adminCookie)).status,
    200
  );
  const second = await post("/api/maintenance/corrective", cmTicket(recordId, 3));
  assert.equal(second.status, 201, JSON.stringify(second.json));
  const secondId = (second.json as { item: Ticket }).item.id;

  // The first ticket can no longer shrink (CM 3 follows it) or grow into CM 3
  assert.equal((await update(id, 1)).status, 400, "a later ticket exists");
  assert.equal((await update(id, 3)).status, 409, "CM 3 is used by the second ticket");
  // Same count, new reason: allowed
  assert.equal((await update(id, 2, "Two sites: Jakarta and Bandung")).status, 200);

  // The second ticket can take the free tabs after it, up to the CM amount
  assert.equal((await update(secondId, 3)).status, 200, "CM 3–5");
  assert.equal((await update(secondId, 4)).status, 400, "only 3 tabs from CM 3");
  d = await detail();
  assert.deepEqual(d.slots.map((s) => s.item?.id ?? null), [id, id, secondId, secondId, secondId]);

  const history = (await api(`/api/activities?entityType=corrective&entityId=${id}`, {}, adminCookie)).json as { items: Array<{ category: string; subject: string; body: string }> };
  const changes = history.items.filter((a) => a.category === "Tickets Used");
  assert.ok(changes.some((a) => a.subject.includes("1 → 3 (CM 1–3)") && a.body === "More sites turned out to be affected"), JSON.stringify(changes));
  assert.ok(changes.some((a) => a.subject.includes("Reason for the 2 CM tickets used updated")));

  // Viewers can't change it
  const viewer = await createTempUser(adminCookie, "viewer");
  const viewerCookie = await loginAs(viewer.email, viewer.password);
  assert.equal((await api(`/api/maintenance/corrective/${id}/tickets`, { method: "POST", body: JSON.stringify({ ticketsUsed: 1, ticketsReason: "Viewer try" }) }, viewerCookie)).status, 403);
  await api(`/api/users/${viewer.id}`, { method: "DELETE" }, adminCookie);

  await dropMaintenanceService(adminCookie, setup);
});

test("Service numbers: CM Option Unlimited has no CM amount; a tab is added for each ticket", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const post = (path: string, body: unknown) => api(path, { method: "POST", body: JSON.stringify(body) }, adminCookie);
  const patch = (path: string, body: unknown) => api(path, { method: "PATCH", body: JSON.stringify(body) }, adminCookie);

  // Standard (the default) still needs a CM amount; an unknown option is refused
  const std = await maintenanceService(adminCookie, { types: ["Corrective"], cmCount: 2, label: "Std" });
  const services = (await api("/api/services", {}, adminCookie)).json as { items: Array<{ id: number; cmOption: string }> };
  assert.equal(services.items.find((s) => s.id === std.serviceId)?.cmOption, "Standard");
  assert.equal((await patch(`/api/services/${std.serviceId}`, { cmOption: "Gold" })).status, 400);

  const setup = await maintenanceService(adminCookie, { types: ["Corrective"], cmCount: 0, cmOption: "Unlimited", label: "Unlim" });
  const recordId = setup.correctiveRecordId!;
  assert.ok(recordId, "Corrective record created");
  type Detail = { record: { used: number; quota: number; unlimited: boolean }; slots: Array<Slot<{ id: number }>> };
  const detail = async () => (await api(`/api/maintenance/corrective/records/${recordId}`, {}, adminCookie)).json as Detail;

  let d = await detail();
  assert.equal(d.record.unlimited, true);
  assert.equal(d.slots.length, 1, "one open tab to start with");

  // A problem may use more tickets than any CM amount; the next tab appears after it
  const first = await post("/api/maintenance/corrective", cmTicket(recordId, 1, { ticketsUsed: 7, ticketsReason: "Seven branch offices affected" }));
  assert.equal(first.status, 201, JSON.stringify(first.json));
  const firstId = (first.json as { item: { id: number } }).item.id;
  d = await detail();
  assert.equal(d.record.used, 7);
  assert.equal(d.slots.length, 8);
  assert.equal(d.slots[7].item, null);
  assert.equal((await post(`/api/maintenance/corrective/${firstId}/tickets`, { ticketsUsed: 12, ticketsReason: "Five more branch offices" })).status, 200, "no quota");
  assert.equal((await detail()).slots.length, 13);

  // Back to Standard needs a CM amount that covers the tickets already used
  assert.equal((await patch(`/api/services/${setup.serviceId}`, { cmOption: "Standard", cmCount: 5 })).status, 400);
  const back = await patch(`/api/services/${setup.serviceId}`, { cmOption: "Standard", cmCount: 12 });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  d = await detail();
  assert.equal(d.record.unlimited, false);
  assert.equal(d.record.quota, 12);

  await dropMaintenanceService(adminCookie, setup);
  await dropMaintenanceService(adminCookie, std);
});

test("Session: idle timeout set in Settings, keep-alive, expired sessions refused", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const put = (body: unknown) => api("/api/settings", { method: "PUT", body: JSON.stringify(body) }, adminCookie);
  const settings = (await api("/api/settings", {}, adminCookie)).json as { session: { idleTimeoutMinutes: number } };
  const original = settings.session.idleTimeoutMinutes;
  assert.ok(original >= 15, `timeout: ${original}`);

  const me = (await api("/api/auth/me", {}, adminCookie)).json as { session: { idleTimeoutMinutes: number } };
  assert.equal(me.session.idleTimeoutMinutes, original);

  assert.equal((await put({ session: { idleTimeoutMinutes: 45 } })).status, 400, "only the listed options");
  assert.equal((await put({ session: { idleTimeoutMinutes: 120 } })).status, 200);
  assert.equal(((await api("/api/auth/me", {}, adminCookie)).json as { session: { idleTimeoutMinutes: number } }).session.idleTimeoutMinutes, 120);

  // Keep-alive: signed-in browsers report activity; anonymous calls are refused
  const ping = await api("/api/auth/activity", { method: "POST" }, adminCookie);
  assert.equal(ping.status, 200);
  assert.equal((ping.json as { idleTimeoutMinutes: number }).idleTimeoutMinutes, 120);
  assert.equal((await api("/api/auth/activity", { method: "POST" })).status, 401);

  // Signed out: the keep-alive can't bring the session back
  const other = await loginAs(ADMIN_EMAIL);
  await api("/api/auth/logout", { method: "POST" }, other);
  assert.equal((await api("/api/auth/activity", { method: "POST" }, other)).status, 401);

  // Only Super Admins (settings:manage) change it
  const viewer = await createTempUser(adminCookie, "viewer");
  const viewerCookie = await loginAs(viewer.email, viewer.password);
  assert.equal((await api("/api/settings", { method: "PUT", body: JSON.stringify({ session: { idleTimeoutMinutes: 15 } }) }, viewerCookie)).status, 403);
  assert.equal((await api("/api/auth/activity", { method: "POST" }, viewerCookie)).status, 200);
  // Pipeline is read-only for Viewers
  assert.equal((await api("/api/pipeline", {}, viewerCookie)).status, 200);
  assert.equal((await api("/api/pipeline", { method: "POST", body: JSON.stringify({ title: "Nope", description: "Viewer try" }) }, viewerCookie)).status, 403);
  await api(`/api/users/${viewer.id}`, { method: "DELETE" }, adminCookie);

  assert.equal((await put({ session: { idleTimeoutMinutes: original } })).status, 200);
});

test("Products & Solutions, Targets, Teams, Recog: achievement and who sees which targets", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const call = (path: string, method: string, body?: unknown, cookie = adminCookie) =>
    api(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, cookie);
  const post = (path: string, body: unknown, cookie = adminCookie) => call(path, "POST", body, cookie);
  const idOf = (r: { json: unknown }) => (r.json as { item: { id: number } }).item.id;
  const stamp = `${Date.now()}${Math.round(Math.random() * 1e4)}`;
  const year = new Date().getUTCFullYear();

  // ---- Products: name, logo, description, status (SKU removed) ----
  const prodA = await post("/api/products", { name: `Firewall A ${stamp}`, description: "NGFW", logo: LOGO, vendorName: "ignored" });
  assert.equal(prodA.status, 201, JSON.stringify(prodA.json));
  const a = (prodA.json as { item: { id: number; name: string; status: string; hasLogo: boolean } }).item;
  assert.equal(a.status, "Active");
  assert.equal(a.hasLogo, true);
  assert.equal(Object.hasOwn(a, "sku"), false, "SKU / License is removed");
  assert.equal(Object.hasOwn(a, "vendorName"), false, "vendor / principal is gone");
  assert.equal((await api(`/api/products/${a.id}/logo`, {}, adminCookie)).status, 200);
  assert.equal((await post("/api/products", { name: `Firewall A ${stamp}` })).status, 409);
  assert.equal((await post("/api/products", { name: `Bad status ${stamp}`, status: "Retired" })).status, 400);
  const prodB = await post("/api/products", { name: `Switch B ${stamp}`, status: "Not Active" });
  assert.equal(prodB.status, 201);
  const b = idOf(prodB);

  // ---- Solutions (with parent Product), then their categories ----
  const sol = await post("/api/solutions", { productId: a.id, name: `Security ${stamp}`, description: "Perimeter", status: "Active" });
  assert.equal(sol.status, 201, JSON.stringify(sol.json));
  assert.equal((sol.json as { item: { productId: number | null; productName: string | null } }).item.productId, a.id);
  const solId = idOf(sol);
  assert.equal((await post("/api/solutions", { name: `Security ${stamp}` })).status, 409);
  assert.equal((await post("/api/solutions", { name: `Bad ${stamp}`, status: "Retired" })).status, 400);
  const withCat = await post(`/api/solutions/${solId}/categories`, { name: "Firewall" });
  assert.equal(withCat.status, 201);
  assert.equal((await post(`/api/solutions/${solId}/categories`, { name: "Firewall" })).status, 409, "a category name once per solution");
  const cats = (withCat.json as { item: { categories: Array<{ id: number; name: string }> } }).item.categories;
  const fwCat = cats[0].id;
  const renamed = await call(`/api/solutions/${solId}/categories/${fwCat}`, "PATCH", { name: "Next-Gen Firewall" });
  assert.equal((renamed.json as { item: { categories: Array<{ name: string }> } }).item.categories[0].name, "Next-Gen Firewall");
  const eol = await call(`/api/solutions/${solId}`, "PATCH", { status: "EOL" });
  assert.equal((eol.json as { item: { status: string } }).item.status, "EOL");
  const other = await post("/api/solutions", { name: `Network ${stamp}`, status: "EOS" });
  const otherId = idOf(other);
  const otherCat = (((await post(`/api/solutions/${otherId}/categories`, { name: "Routing" })).json as { item: { categories: Array<{ id: number }> } }).item.categories[0]).id;

  // ---- Teams, and a user with a team and Product Assigned ----
  const team = await post("/api/teams", { name: `Team ${stamp}`, description: "Security squad" });
  assert.equal(team.status, 201, JSON.stringify(team.json));
  const teamId = idOf(team);
  assert.equal((await post("/api/teams", { name: `Team ${stamp}` })).status, 409);
  const roles = (await api("/api/roles", {}, adminCookie)).json as { items: Array<{ id: number; slug: string }> };
  const engineerRole = roles.items.find((r) => r.slug === "field_engineer")!.id;
  const email = `targets-${stamp}@vms-test.example`;
  const created = await post("/api/users", { name: `Target Owner ${stamp}`, email, password: "test-password-123", jobTitle: "Sales Engineer", roleId: engineerRole, teamId, productIds: [a.id] });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const engineerId = idOf(created);
  assert.equal((await post("/api/users", { name: "No team", email: `x-${email}`, password: "test-password-123", jobTitle: "QA", roleId: engineerRole, teamId: 99_999_999 })).status, 400);
  type Member = { id: number; teamId: number | null; teamName: string | null; productIds: number[] };
  const member = async () => ((await api("/api/users", {}, adminCookie)).json as { items: Member[] }).items.find((u) => u.id === engineerId)!;
  assert.equal((await member()).teamName, `Team ${stamp}`);
  assert.deepEqual((await member()).productIds, [a.id]);
  const teams = (await api("/api/teams", {}, adminCookie)).json as { items: Array<{ id: number; members: Array<{ id: number }> }> };
  assert.deepEqual(teams.items.find((t) => t.id === teamId)?.members.map((m) => m.id), [engineerId]);
  const engineerCookie = await loginAs(email, "test-password-123");
  assert.equal((await post("/api/teams", { name: `Nope ${stamp}` }, engineerCookie)).status, 403, "teams need users:manage");

  // ---- Targets of the year ----
  const target = { productId: a.id, year, startDate: `${year}-01-01`, endDate: `${year}-12-31`, targetProductsIdr: 100_000_000, targetServicesIdr: 50_000_000 };
  const tA = await post("/api/product-targets", target);
  assert.equal(tA.status, 201, JSON.stringify(tA.json));
  const tAId = idOf(tA);
  assert.equal((await post("/api/product-targets", target)).status, 409, "one target per product and year");
  assert.equal((await post("/api/product-targets", { ...target, year: year + 1, startDate: `${year + 1}-12-31`, endDate: `${year + 1}-01-01` })).status, 400, "end before start");
  assert.equal((await post("/api/product-targets", { ...target, productId: b, targetProductsIdr: 10_000_000 })).status, 201);
  assert.equal((await post("/api/product-targets", target, engineerCookie)).status, 403, "targets need products:write");

  // ---- Service Numbers: Recog (by hand, with its date), Solution and Category ----
  const customer = await post("/api/customers", { name: `Target Cust ${stamp}`, industry: "Finance", contactName: "Tia", contactEmail: "t@target.example", logo: LOGO });
  const customerId = idOf(customer);
  const srvBase = {
    customerId,
    productId: a.id,
    startDate: dayOffset(-30),
    endDate: dayOffset(330),
    serviceTypes: ["Installation", "Preventive"],
    licenseType: "Subscription",
    licenseQty: 10,
    licensePriceIdr: 25_000_000,
    installPriceIdr: 40_000_000,
    pmPriceIdr: 10_000_000,
    pmCount: 2,
  };
  assert.equal((await post("/api/services", { ...srvBase, serviceNumber: `SRV-R0-${stamp}`, title: "No date", recogStatus: "Recog" })).status, 400, "Recog needs its date");
  assert.equal((await post("/api/services", { ...srvBase, serviceNumber: `SRV-R0-${stamp}`, title: "Wrong cat", solutionId: solId, solutionCategoryId: otherCat })).status, 400, "category of another solution");
  assert.equal((await post("/api/services", { ...srvBase, serviceNumber: `SRV-R0-${stamp}`, title: "Cat only", solutionCategoryId: fwCat })).status, 400, "category without its solution");
  const s1 = await post("/api/services", { ...srvBase, serviceNumber: `SRV-R1-${stamp}`, title: "Recognized", recogStatus: "Recog", recogDate: `${year}-03-15`, solutionId: solId, solutionCategoryId: fwCat });
  assert.equal(s1.status, 201, JSON.stringify(s1.json));
  const s1Id = idOf(s1);
  const s2 = await post("/api/services", { ...srvBase, serviceNumber: `SRV-R2-${stamp}`, title: "Not yet", installPriceIdr: 30_000_000, recogDate: `${year}-04-01` });
  const s2Id = idOf(s2);
  assert.equal((s2.json as { item: { recogStatus: string; recogDate: string | null } }).item.recogDate, null, "Not Recog has no date");
  const s3 = await post("/api/services", { ...srvBase, serviceNumber: `SRV-R3-${stamp}`, title: "Last year", recogStatus: "Recog", recogDate: `${year - 1}-12-31` });
  assert.equal(s3.status, 201);

  type ServiceRow = { id: number; recogStatus: string; recogDate: string | null; solutionName: string | null; solutionCategoryName: string | null; solutionId: number | null; solutionCategoryId: number | null };
  const serviceRow = async (id: number) => ((await api("/api/services", {}, adminCookie)).json as { items: ServiceRow[] }).items.find((r) => r.id === id)!;
  const row1 = await serviceRow(s1Id);
  assert.equal(row1.solutionName, `Security ${stamp}`);
  assert.equal(row1.solutionCategoryName, "Next-Gen Firewall");
  assert.equal(row1.recogStatus, "Recog");
  assert.equal(row1.recogDate?.slice(0, 10), `${year}-03-15`);

  type Target = { id: number; productId: number; achievedProductsIdr: number; achievedServicesIdr: number; recogServiceCount: number; userIds: number[] };
  const targetA = async () => ((await api("/api/product-targets", {}, adminCookie)).json as { items: Target[] }).items.find((t) => t.id === tAId)!;
  let t = await targetA();
  assert.equal(t.achievedProductsIdr, 25_000_000, "only Recog within the period: License → Products");
  assert.equal(t.achievedServicesIdr, 50_000_000, "Installation + Maintenance (PM + CM) → Services");
  assert.equal(t.recogServiceCount, 1);
  assert.deepEqual(t.userIds, [engineerId]);

  // Recognizing S2 later adds it; Not Recog again clears the date and takes it off
  assert.equal((await call(`/api/services/${s2Id}`, "PATCH", { recogStatus: "Recog" })).status, 400, "Recog needs its date");
  assert.equal((await call(`/api/services/${s2Id}`, "PATCH", { recogStatus: "Recog", recogDate: `${year}-06-30` })).status, 200);
  t = await targetA();
  assert.equal(t.achievedProductsIdr, 50_000_000);
  assert.equal(t.achievedServicesIdr, 90_000_000, "S2's Installation (30M) + PM (10M) added");
  assert.equal(t.recogServiceCount, 2);
  assert.equal((await call(`/api/services/${s2Id}`, "PATCH", { recogStatus: "Not Recog" })).status, 200);
  assert.equal((await serviceRow(s2Id)).recogDate, null);
  assert.equal((await targetA()).achievedProductsIdr, 25_000_000);
  // A date edit alone keeps it Recog
  assert.equal((await call(`/api/services/${s1Id}`, "PATCH", { recogDate: `${year}-05-01` })).status, 200);
  assert.equal((await serviceRow(s1Id)).recogStatus, "Recog");

  // A new solution drops the old category; deleting a category keeps the solution
  assert.equal((await call(`/api/services/${s1Id}`, "PATCH", { solutionId: otherId })).status, 200);
  assert.equal((await serviceRow(s1Id)).solutionCategoryId, null);
  assert.equal((await call(`/api/services/${s1Id}`, "PATCH", { solutionId: solId, solutionCategoryId: fwCat })).status, 200);
  assert.equal((await call(`/api/solutions/${solId}/categories/${fwCat}`, "DELETE")).status, 200);
  const afterCat = await serviceRow(s1Id);
  assert.equal(afterCat.solutionId, solId);
  assert.equal(afterCat.solutionCategoryId, null);

  // ---- Dashboard: Recog vs Not Recog, and targets by who is asking ----
  type Split = { count: number; totalIdr: number; productsIdr: number; servicesIdr: number };
  type OverviewRow = { id: number; code: string; project: string; customer: string; status: string; detail: string | null; picName: string; href: string };
  type Dash = {
    year: number;
    metrics: Record<string, number>;
    recognition: { recog: Split; notRecog: Split; recogThisYear: Split };
    targets: { all: boolean; items: Target[] };
    overview: {
      all: boolean;
      implementations: OverviewRow[];
      poc: OverviewRow[];
      preventive: OverviewRow[];
      corrective: OverviewRow[];
    };
  };
  const adminDash = (await api("/api/dashboard", {}, adminCookie)).json as Dash;
  assert.equal(adminDash.year, new Date().getFullYear());
  for (const key of ["openCorrective", "activePm", "overduePm", "activeImplementations", "lateImplementations", "activePocs", "overduePocs"]) {
    assert.equal(typeof adminDash.metrics[key], "number", `metrics.${key}`);
  }
  assert.equal(adminDash.overview.all, true, "Super Admin sees all PICs in Overview tables");
  for (const key of ["implementations", "poc", "preventive", "corrective"] as const) {
    assert.ok(Array.isArray(adminDash.overview[key]), `overview.${key} is an array`);
  }
  // S1 (Recog this year) counts in Recog this year; S3 (Recog last year) only in Recog overall
  assert.ok(adminDash.recognition.recogThisYear.count >= 1);
  assert.ok(adminDash.recognition.recog.count >= adminDash.recognition.recogThisYear.count + 1);
  const r = adminDash.recognition.recog;
  assert.equal(r.productsIdr + r.servicesIdr, r.totalIdr, "Recog total = Products (License) + Services");
  assert.equal(adminDash.targets.all, true, "Super Admin sees every product's targets");
  assert.ok(adminDash.targets.items.some((x) => x.productId === b));
  assert.ok(adminDash.recognition.recog.count >= 2);
  assert.ok(adminDash.recognition.recog.totalIdr >= 100_000_000);
  assert.ok(adminDash.recognition.notRecog.count >= 1);
  const ownDash = (await api("/api/dashboard", {}, engineerCookie)).json as Dash;
  assert.equal(ownDash.targets.all, false);
  assert.equal(ownDash.overview.all, false, "non-super-admin only sees items assigned to them in Overview");
  assert.deepEqual([...new Set(ownDash.targets.items.map((x) => x.productId))], [a.id], "an engineer sees the targets of their own products");
  assert.equal((await call(`/api/users/${engineerId}`, "PATCH", { productIds: [] })).status, 200);
  assert.deepEqual(((await api("/api/dashboard", {}, engineerCookie)).json as Dash).targets.items, []);

  // ---- Lookups carry solutions (with categories), teams, product status, users' team ----
  const lookups = (await api("/api/lookups", {}, adminCookie)).json as {
    products: Array<{ id: number; status: string }>;
    solutions: Array<{ id: number; categories: unknown[] }>;
    teams: Array<{ id: number }>;
    users: Array<{ id: number; teamId: number | null }>;
  };
  assert.equal(lookups.products.find((p) => p.id === b)?.status, "Not Active");
  assert.ok(lookups.solutions.some((x) => x.id === otherId && x.categories.length === 1));
  assert.ok(lookups.teams.some((x) => x.id === teamId));
  assert.equal(lookups.users.find((u) => u.id === engineerId)?.teamId, teamId);

  // ---- Deletes: a team frees its members; solutions and products go to the Recycle Bin ----
  assert.equal((await call(`/api/teams/${teamId}`, "DELETE")).status, 200);
  assert.equal((await member()).teamId, null);
  assert.equal((await call(`/api/products/${a.id}`, "DELETE")).status, 200);
  type BinRow = { id: number; module: string; entityId: number; includes: string | null };
  const bin = async () => ((await api("/api/recycle-bin", {}, adminCookie)).json as { items: BinRow[] }).items;
  const productEntry = (await bin()).find((e) => e.module === "product" && e.entityId === a.id);
  assert.ok(productEntry, "product in the Recycle Bin");
  assert.match(productEntry.includes ?? "", /product target/);
  assert.equal((await post(`/api/recycle-bin/${productEntry.id}/restore`, {})).status, 200);
  assert.ok((await targetA()), "restoring the product brings its target back");
  assert.equal((await call(`/api/solutions/${solId}`, "DELETE")).status, 200);
  assert.equal((await serviceRow(s1Id)).solutionId, null);
  const solutionEntry = (await bin()).find((e) => e.module === "solution" && e.entityId === solId);
  assert.ok(solutionEntry, "solution in the Recycle Bin");
  assert.equal((await post(`/api/recycle-bin/${solutionEntry.id}/restore`, {})).status, 200);
  assert.ok(((await api("/api/solutions", {}, adminCookie)).json as { items: Array<{ id: number }> }).items.some((x) => x.id === solId));

  // Clean up
  assert.equal((await call(`/api/customers/${customerId}`, "DELETE")).status, 200);
  assert.equal((await call(`/api/users/${engineerId}`, "DELETE")).status, 200);
  for (const id of [a.id, b]) assert.equal((await call(`/api/products/${id}`, "DELETE")).status, 200);
  for (const id of [solId, otherId]) assert.equal((await call(`/api/solutions/${id}`, "DELETE")).status, 200);
});

test("Records: Status OnGoing → BAST (button, once) → PO/Closed when the Service Number is Recog; service Closed", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const call = (path: string, method: string, body?: unknown, cookie = adminCookie) =>
    api(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, cookie);
  const setup = await maintenanceService(adminCookie, { types: ["Corrective", "Preventive"], cmCount: 2, pmCount: 2, label: "Bast" });
  const cmId = setup.correctiveRecordId!;
  const pmId = setup.preventiveRecordId!;
  assert.ok(cmId && pmId, "both records are created from the service");

  type Rec = { status: string; statusDate: string; bastAt: string | null; createdAt: string; service: { status: string; recogStatus: string } };
  const recordOf = async (kind: string, id: number) => ((await api(`/api/maintenance/${kind}/records/${id}`, {}, adminCookie)).json as { record: Rec }).record;
  const listed = async (kind: string, id: number) =>
    ((await api(`/api/maintenance/${kind}/records`, {}, adminCookie)).json as { items: Array<{ id: number; status: string; statusDate: string }> }).items.find((r) => r.id === id);
  const today = new Date().toISOString().slice(0, 10);

  // New records are OnGoing, dated the day they were made
  let cm = await recordOf("corrective", cmId);
  assert.equal(cm.status, "OnGoing");
  assert.equal(cm.statusDate.slice(0, 10), cm.createdAt.slice(0, 10));
  assert.equal(cm.bastAt, null);
  assert.equal(cm.service.status, "Active");
  assert.equal((await listed("preventive", pmId))?.status, "OnGoing", "the list shows the same Status");

  // BAST needs maintenance:write
  const viewer = await createTempUser(adminCookie, "viewer");
  const viewerCookie = await loginAs(viewer.email, viewer.password);
  assert.equal((await call(`/api/maintenance/corrective/records/${cmId}/bast`, "POST", undefined, viewerCookie)).status, 403);
  assert.equal((await api(`/api/maintenance/corrective/records/${cmId}/bast`, { method: "POST" })).status, 401);
  assert.equal((await call(`/api/users/${viewer.id}`, "DELETE")).status, 200);

  // BAST: OnGoing → BAST with today's date, once
  const bast = await call(`/api/maintenance/corrective/records/${cmId}/bast`, "POST");
  assert.equal(bast.status, 200, JSON.stringify(bast.json));
  assert.equal((bast.json as { record: Rec }).record.status, "BAST");
  cm = await recordOf("corrective", cmId);
  assert.equal(cm.status, "BAST");
  assert.equal(cm.statusDate.slice(0, 10), today);
  assert.ok(cm.bastAt);
  const again = await call(`/api/maintenance/corrective/records/${cmId}/bast`, "POST");
  assert.equal(again.status, 400, "the BAST button is blocked once used");
  assert.match((again.json as { error: string }).error, /already BAST/);
  assert.equal((await listed("corrective", cmId))?.status, "BAST");
  assert.equal((await call(`/api/maintenance/preventive/records/${cmId}/bast`, "POST")).status, 404, "kind must match");
  assert.equal((await recordOf("preventive", pmId)).status, "OnGoing", "BAST is per record");

  // Recog on the Service Number: service Closed, all its records PO/Closed (Date = today)
  const recog = await call(`/api/services/${setup.serviceId}`, "PATCH", { recogStatus: "Recog", recogDate: today });
  assert.equal(recog.status, 200, JSON.stringify(recog.json));
  assert.equal((recog.json as { item: { status: string } }).item.status, "Closed");
  const services = ((await api("/api/services", {}, adminCookie)).json as { items: Array<{ id: number; status: string }> }).items;
  assert.equal(services.find((x) => x.id === setup.serviceId)?.status, "Closed");
  for (const [kind, id] of [["corrective", cmId], ["preventive", pmId]] as const) {
    const r = await recordOf(kind, id);
    assert.equal(r.status, "PO/Closed", `${kind} record closed`);
    assert.equal(r.statusDate.slice(0, 10), today);
    assert.equal(r.service.status, "Closed");
  }
  const closedBast = await call(`/api/maintenance/preventive/records/${pmId}/bast`, "POST");
  assert.equal(closedBast.status, 400, "no BAST on a closed record");
  // The scheduler's status sync leaves a Recog service Closed
  assert.equal((await call(`/api/services/${setup.serviceId}`, "PATCH", { title: "Bast service renamed" })).status, 200);
  assert.equal((await recordOf("corrective", cmId)).service.status, "Closed");

  // Undoing Recog reopens them: back to BAST where it was pressed, OnGoing elsewhere
  assert.equal((await call(`/api/services/${setup.serviceId}`, "PATCH", { recogStatus: "Not Recog" })).status, 200);
  assert.equal((await recordOf("corrective", cmId)).status, "BAST");
  assert.equal((await recordOf("preventive", pmId)).status, "OnGoing");
  assert.equal((await recordOf("preventive", pmId)).service.status, "Active");

  // A service registered as Recog gets closed records from the start
  const stamp = `${Date.now()}${Math.round(Math.random() * 1e4)}`;
  const pre = await call("/api/services", "POST", {
    serviceNumber: `SRV-RECOG-${stamp}`,
    title: "Already recognized",
    serviceTypes: ["Corrective"],
    cmCount: 1,
    startDate: dayOffset(-30),
    endDate: dayOffset(300),
    customerId: setup.customerId,
    recogStatus: "Recog",
    recogDate: today,
  });
  assert.equal(pre.status, 201, JSON.stringify(pre.json));
  assert.equal((pre.json as { item: { status: string } }).item.status, "Closed");
  const preId = (pre.json as { item: { id: number } }).item.id;
  const preRecord = ((await api("/api/maintenance/corrective/records", {}, adminCookie)).json as { items: Array<{ id: number; serviceNumberId: number; status: string }> }).items.find(
    (r) => r.serviceNumberId === preId
  );
  assert.equal(preRecord?.status, "PO/Closed");

  await dropMaintenanceService(adminCookie, setup);
});

test("Customers & Partners: names are unique; Service Numbers carry the product's license", async () => {
  const adminCookie = await loginAs(ADMIN_EMAIL);
  const call = (path: string, method: string, body?: unknown) =>
    api(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, adminCookie);
  const post = (path: string, body: unknown) => call(path, "POST", body);
  const idOf = (r: { json: unknown }) => (r.json as { item: { id: number } }).item.id;
  const errorOf = (r: { json: unknown }) => (r.json as { error?: string }).error ?? "";
  const stamp = `${Date.now()}${Math.round(Math.random() * 1e4)}`;
  const cust = (name: string) => ({ name, industry: "Retail", contactName: "Uma", contactEmail: "u@unique.example", logo: LOGO });
  const ptr = (name: string) => ({ name, partnerType: "Reseller", specialization: "Licensing", contactName: "Pia", contactEmail: "p@unique.example" });

  // ---- Customer names: unique, ignoring case and extra spaces; stored tidy ----
  const c1 = await post("/api/customers", cust(`  PT Unik   Jaya ${stamp} `));
  assert.equal(c1.status, 201, JSON.stringify(c1.json));
  const c1Id = idOf(c1);
  assert.equal((c1.json as { item: { name: string } }).item.name, `PT Unik Jaya ${stamp}`, "trimmed, inner spaces collapsed");
  const dup = await post("/api/customers", cust(`pt unik jaya ${stamp}`));
  assert.equal(dup.status, 409, "same name in other case");
  assert.match(errorOf(dup), /already exists/);
  assert.equal((await post("/api/customers", cust(`PT  UNIK JAYA ${stamp}`))).status, 409, "same name with extra spaces");
  const c2 = await post("/api/customers", cust(`PT Lain ${stamp}`));
  assert.equal(c2.status, 201);
  const c2Id = idOf(c2);
  assert.equal((await call(`/api/customers/${c2Id}`, "PATCH", { name: `PT UNIK JAYA ${stamp}` })).status, 409, "renaming onto another customer");
  assert.equal((await call(`/api/customers/${c1Id}`, "PATCH", { name: `PT Unik Jaya ${stamp}` })).status, 200, "saving its own name");
  assert.equal((await call(`/api/customers/${c1Id}`, "PATCH", { notes: "no name in the patch" })).status, 200);

  // ---- Partner names: unique among partners; a partner may share a customer's name ----
  const p1 = await post("/api/partners", ptr(`PT Unik Jaya ${stamp}`));
  assert.equal(p1.status, 201, "a company can be both a customer and a partner");
  const p1Id = idOf(p1);
  const pDup = await post("/api/partners", ptr(` pt unik jaya ${stamp}`));
  assert.equal(pDup.status, 409);
  assert.match(errorOf(pDup), /business partner/);
  const p2 = await post("/api/partners", ptr(`Other Partner ${stamp}`));
  assert.equal((await call(`/api/partners/${idOf(p2)}`, "PATCH", { name: `PT Unik Jaya ${stamp}` })).status, 409);

  // ---- Restoring a binned customer whose name was taken since is refused ----
  assert.equal((await call(`/api/customers/${c2Id}`, "DELETE")).status, 200);
  const c3 = await post("/api/customers", cust(`pt lain ${stamp}`));
  assert.equal(c3.status, 201, "the name is free once the old customer is binned");
  type BinRow = { id: number; module: string; entityId: number };
  const entry = ((await api("/api/recycle-bin", {}, adminCookie)).json as { items: BinRow[] }).items.find((e) => e.module === "customer" && e.entityId === c2Id);
  assert.ok(entry);
  const blocked = await post(`/api/recycle-bin/${entry.id}/restore`, {});
  assert.equal(blocked.status, 409);
  assert.match(errorOf(blocked), /already exists/);
  assert.equal((await call(`/api/customers/${idOf(c3)}`, "DELETE")).status, 200);
  assert.equal((await post(`/api/recycle-bin/${entry.id}/restore`, {})).status, 200, "restores once the name is free again");

  // ---- License on a Service Number ----
  const prod = await post("/api/products", { sku: `LIC-${stamp}`, name: `Licensed Product ${stamp}` });
  assert.equal(prod.status, 201);
  const productId = idOf(prod);
  const base = {
    customerId: c1Id,
    title: "Licensed service",
    serviceTypes: ["Installation"],
    installPriceIdr: 5_000_000,
    startDate: dayOffset(-5),
    endDate: dayOffset(360),
  };
  const sn = (n: string) => `SRV-LIC${n}-${stamp}`;
  assert.equal((await post("/api/services", { ...base, serviceNumber: sn("0"), licenseType: "Perpetual", licenseQty: 5 })).status, 400, "a license needs its Product");
  assert.equal((await post("/api/services", { ...base, serviceNumber: sn("0"), licensePriceIdr: 1_000_000 })).status, 400, "a License price needs its Product");
  assert.equal((await post("/api/services", { ...base, serviceNumber: sn("0"), productId, licenseQty: 5 })).status, 400, "a Qty needs the License Type");
  assert.equal((await post("/api/services", { ...base, serviceNumber: sn("0"), productId, licenseType: "Trial" })).status, 400, "a License Type needs a Qty");
  assert.equal((await post("/api/services", { ...base, serviceNumber: sn("0"), productId, licenseType: "Lifetime", licenseQty: 1 })).status, 400, "unknown License Type");

  const s1 = await post("/api/services", { ...base, serviceNumber: sn("1"), productId, licenseType: "Subscription", licenseQty: 25, licensePriceIdr: 15_000_000 });
  assert.equal(s1.status, 201, JSON.stringify(s1.json));
  const s1Item = (s1.json as { item: { id: number; licenseType: string; licenseQty: number; licensePriceIdr: number; priceIdr: number } }).item;
  assert.equal(s1Item.licenseType, "Subscription");
  assert.equal(s1Item.licenseQty, 25);
  assert.equal(s1Item.priceIdr, 20_000_000, "Price Service = License + Installation");
  // A service without a license still saves; it shows as Qty 0 / no type
  const s2 = await post("/api/services", { ...base, serviceNumber: sn("2"), productId });
  assert.equal(s2.status, 201);
  assert.equal((s2.json as { item: { licenseType: string | null; licenseQty: number } }).item.licenseType, null);

  // Editing: change the Qty alone; clearing the type clears the Qty; dropping the Product with a license is refused
  assert.equal((await call(`/api/services/${s1Item.id}`, "PATCH", { licenseQty: 30 })).status, 200);
  assert.equal((await call(`/api/services/${s1Item.id}`, "PATCH", { productId: null })).status, 400);
  assert.equal((await call(`/api/services/${idOf(s2)}`, "PATCH", { licenseType: "NFR", licenseQty: 2 })).status, 200);
  const cleared = await call(`/api/services/${idOf(s2)}`, "PATCH", { licenseType: null, licenseQty: 0 });
  assert.equal(cleared.status, 200);
  assert.equal((cleared.json as { item: { licenseType: string | null } }).item.licenseType, null);

  // ---- The customer lists the products and licenses from its Service Numbers ----
  type License = { serviceId: number; serviceNumber: string; productName: string | null; licenseType: string | null; licenseQty: number; serviceStatus: string };
  const listed = ((await api("/api/customers", {}, adminCookie)).json as { items: Array<{ id: number; serviceCount: number; licenses: License[] }> }).items.find((c) => c.id === c1Id);
  assert.ok(listed);
  assert.equal(listed.serviceCount, 2);
  const lic = listed.licenses.find((l) => l.serviceId === s1Item.id);
  assert.deepEqual(
    lic && { productName: lic.productName, licenseType: lic.licenseType, licenseQty: lic.licenseQty, serviceStatus: lic.serviceStatus },
    { productName: `Licensed Product ${stamp}`, licenseType: "Subscription", licenseQty: 30, serviceStatus: "Active" }
  );

  // Clean up
  assert.equal((await call(`/api/customers/${c1Id}`, "DELETE")).status, 200);
  assert.equal((await call(`/api/customers/${c2Id}`, "DELETE")).status, 200);
  for (const id of [p1Id, idOf(p2)]) assert.equal((await call(`/api/partners/${id}`, "DELETE")).status, 200);
  assert.equal((await call(`/api/products/${productId}`, "DELETE")).status, 200);
});
