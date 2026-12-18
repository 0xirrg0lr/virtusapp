// Pure rules for service numbers (no server or database needed): status from the End Date,
// the Service Type checkboxes, and the first Preventive visit.
import assert from "node:assert/strict";
import test from "node:test";
import { currentVisitIds } from "../src/shared/pm";
import {
  addMonthsUtc,
  choiceFromTypes,
  normalizeServiceTypes,
  servicePrice,
  serviceStatus,
  serviceTypeSummary,
  spreadVisitDates,
  typeChoiceProblem,
  typesFromChoice,
} from "../src/shared/serviceRules";

const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

test("addMonthsUtc keeps the day, or clamps to the last day of a shorter month", () => {
  assert.equal(addMonthsUtc(utc("2026-12-01"), 3).toISOString(), "2027-03-01T00:00:00.000Z");
  assert.equal(addMonthsUtc(utc("2026-08-31"), 3).toISOString(), "2026-11-30T00:00:00.000Z");
  assert.equal(addMonthsUtc(utc("2027-11-30"), 3).toISOString(), "2028-02-29T00:00:00.000Z"); // leap year
  assert.equal(addMonthsUtc(utc("2026-11-15"), 3).toISOString(), "2027-02-15T00:00:00.000Z"); // across the new year
});

test("Status follows the End Date: Active → Expiring Soon at 3 months left → Expired when reached", () => {
  const now = utc("2026-12-01");
  // far from the end: Active (what every normal new service starts as)
  assert.equal(serviceStatus(utc("2027-12-01"), now), "Active");
  assert.equal(serviceStatus(utc("2027-03-02"), now), "Active"); // 3 months and a day left
  // 3 months or less left
  assert.equal(serviceStatus(utc("2027-03-01"), now), "Expiring Soon"); // exactly 3 months left
  assert.equal(serviceStatus(utc("2026-12-31"), now), "Expiring Soon");
  assert.equal(serviceStatus(new Date(now.getTime() + 1), now), "Expiring Soon"); // one millisecond left
  // the End Date is reached
  assert.equal(serviceStatus(now, now), "Expired");
  assert.equal(serviceStatus(utc("2026-11-30"), now), "Expired");
  // strings and timestamps work too (the API sends ISO strings)
  assert.equal(serviceStatus("2027-12-01T00:00:00.000Z", now.getTime()), "Active");
});

test("A service flips status as time passes", () => {
  const end = utc("2027-06-30");
  assert.equal(serviceStatus(end, utc("2027-03-29")), "Active");
  assert.equal(serviceStatus(end, utc("2027-03-30")), "Expiring Soon"); // 3 months before 30 Jun
  assert.equal(serviceStatus(end, utc("2027-06-29")), "Expiring Soon");
  assert.equal(serviceStatus(end, utc("2027-06-30")), "Expired");
});

test("Service Type: Installation, or Maintenance → Preventive / Corrective, stored as three types", () => {
  assert.deepEqual(normalizeServiceTypes(["Corrective", "Installation", "Installation", "Bogus"]), ["Installation", "Corrective"]);
  assert.deepEqual(normalizeServiceTypes(null), []);

  const none = { installation: false, maintenance: false, preventive: false, corrective: false };
  assert.equal(typeChoiceProblem(none), "Choose Installation, Maintenance, or both.");
  assert.equal(typeChoiceProblem({ ...none, maintenance: true }), "Maintenance needs Preventive, Corrective, or both.");
  assert.equal(typeChoiceProblem({ ...none, installation: true }), null);
  assert.equal(typeChoiceProblem({ ...none, maintenance: true, corrective: true }), null);

  assert.deepEqual(typesFromChoice({ ...none, installation: true }), ["Installation"]);
  assert.deepEqual(typesFromChoice({ installation: true, maintenance: true, preventive: true, corrective: true }), ["Installation", "Preventive", "Corrective"]);
  assert.deepEqual(typesFromChoice({ ...none, maintenance: true, corrective: true }), ["Corrective"]);
  // children only count while Maintenance is ticked
  assert.deepEqual(typesFromChoice({ ...none, preventive: true, corrective: true }), []);

  // what is saved comes back as the same checkboxes
  for (const types of [["Installation"], ["Preventive"], ["Corrective"], ["Preventive", "Corrective"], ["Installation", "Preventive", "Corrective"]] as const) {
    assert.deepEqual(typesFromChoice(choiceFromTypes(types)), [...types]);
  }
  assert.deepEqual(choiceFromTypes([]), none);
  assert.deepEqual(choiceFromTypes(null), none);
});

test("Service Type reads back as Installation / Maintenance (kinds)", () => {
  assert.equal(serviceTypeSummary(["Installation"]), "Installation");
  assert.equal(serviceTypeSummary(["Corrective"]), "Maintenance (Corrective)");
  assert.equal(serviceTypeSummary(["Corrective", "Preventive"]), "Maintenance (Preventive + Corrective)");
  assert.equal(serviceTypeSummary(["Installation", "Preventive"]), "Installation + Maintenance (Preventive)");
  assert.equal(serviceTypeSummary([]), "");
  assert.equal(serviceTypeSummary(null), "");
});

test("Price Service: Total = License + Installation + Maintenance (PM + CM), each type's part only while it is ticked", () => {
  const prices = { installPriceIdr: 10_000_000, pmPriceIdr: 4_000_000, cmPriceIdr: 2_500_000 };
  assert.deepEqual(servicePrice({ serviceTypes: ["Installation", "Preventive", "Corrective"], ...prices }), {
    license: 0,
    install: 10_000_000,
    pm: 4_000_000,
    cm: 2_500_000,
    maintenance: 6_500_000,
    products: 0,
    services: 16_500_000,
    total: 16_500_000,
  });
  // The License price always counts, and is the Products part; Installation + Maintenance are Services
  const licensed = servicePrice({ serviceTypes: ["Installation", "Corrective"], licensePriceIdr: 7_000_000, ...prices });
  assert.deepEqual([licensed.products, licensed.services, licensed.total], [7_000_000, 12_500_000, 19_500_000]);
  assert.equal(servicePrice({ serviceTypes: [], licensePriceIdr: 3_000_000 }).total, 3_000_000);
  assert.equal(servicePrice({ serviceTypes: ["Preventive"], licensePriceIdr: null, pmPriceIdr: 1 }).license, 0);
  // only Corrective ticked: Installation and PM prices are ignored
  assert.equal(servicePrice({ serviceTypes: ["Corrective"], ...prices }).total, 2_500_000);
  assert.equal(servicePrice({ serviceTypes: ["Installation"], ...prices }).maintenance, 0);
  assert.equal(servicePrice({ serviceTypes: [], ...prices }).total, 0);
  // missing parts read as 0
  assert.equal(servicePrice({ serviceTypes: ["Preventive"], pmPriceIdr: null }).total, 0);
});

test("Preventive visits are spread evenly over the contract, in the middle of each period, at 09:00 WIB", () => {
  const four = spreadVisitDates(utc("2027-01-01"), utc("2028-01-01"), 4).map((d) => d.toISOString());
  assert.deepEqual(four, ["2027-02-15T02:00:00.000Z", "2027-05-17T02:00:00.000Z", "2027-08-17T02:00:00.000Z", "2027-11-16T02:00:00.000Z"]);
  const twelve = spreadVisitDates(utc("2027-01-01"), utc("2028-01-01"), 12);
  assert.equal(twelve.length, 12);
  for (let i = 1; i < twelve.length; i++) assert.ok(twelve[i] > twelve[i - 1], "visits are in order");
  assert.ok(twelve[0] > utc("2027-01-01") && twelve[11] < utc("2028-01-01"), "never on the first or last day");
  assert.deepEqual(spreadVisitDates(utc("2027-01-01"), utc("2028-01-01"), 0), []);
  // an end before the start doesn't produce dates in the past of `from`
  assert.ok(spreadVisitDates(utc("2027-01-01"), utc("2026-01-01"), 2).every((d) => d >= utc("2027-01-01")));
});

test("Only the visit that is up next on each Preventive record is current", () => {
  const visits = [
    { id: 1, recordId: 7, sequence: 1, status: "Completed" },
    { id: 2, recordId: 7, sequence: 2, status: "Scheduled" },
    { id: 3, recordId: 7, sequence: 3, status: "Scheduled" },
    { id: 4, recordId: 8, sequence: 1, status: "In Progress" },
    { id: 5, recordId: 8, sequence: 2, status: "Scheduled" },
    { id: 6, recordId: null, sequence: null, status: "Scheduled" }, // stand-alone (before records existed)
    { id: 7, recordId: 9, sequence: 1, status: "Completed" },
  ];
  assert.deepEqual([...currentVisitIds(visits)].sort(), [2, 4, 6]);
});
