import { asc, eq, sql } from "drizzle-orm";
import {
  businessPartners,
  correctiveMaintenances,
  customers,
  db,
  events,
  jobTitles,
  pipelineDeals,
  preventiveMaintenances,
  products,
  roles,
  serviceNumbers,
  solutionCategories,
  solutions,
  teams,
  users,
} from "@/db";
import type { JobTitleTier } from "@/shared/constants";
import { normalizeServiceTypes } from "@/shared/serviceRules";
import { isCurrentVisit } from "./preventive";
import type { LookupsData } from "@/shared/types";

const count = sql<number>`count(*)::int`;

export async function getLookups(): Promise<LookupsData> {
  const [
    customerRows,
    partnerRows,
    productRows,
    serviceRows,
    userRows,
    roleRows,
    cmOpen,
    pmOpen,
    dealOpen,
    evtScheduled,
    solutionRows,
    categoryRows,
    jobTitleRows,
    teamRows,
  ] = await Promise.all([
    db.select({ id: customers.id, name: customers.name, code: customers.code }).from(customers).orderBy(asc(customers.name)),
    db
      .select({ id: businessPartners.id, name: businessPartners.name, code: businessPartners.code })
      .from(businessPartners)
      .orderBy(asc(businessPartners.name)),
    db
      .select({
        id: products.id,
        name: products.name,
        status: products.status,
        hasLogo: sql<boolean>`${products.logo} is not null`,
      })
      .from(products)
      .orderBy(asc(products.name)),
    db
      .select({
        id: serviceNumbers.id,
        serviceNumber: serviceNumbers.serviceNumber,
        title: serviceNumbers.title,
        customerId: serviceNumbers.customerId,
        serviceTypes: serviceNumbers.serviceTypes,
      })
      .from(serviceNumbers)
      .orderBy(asc(serviceNumbers.serviceNumber)),
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        jobTitle: users.jobTitle,
        avatarColor: users.avatarColor,
        hasAvatar: sql<boolean>`${users.avatar} is not null`,
        updatedAt: users.updatedAt,
        availability: users.availability,
        isActive: users.isActive,
        teamId: users.teamId,
      })
      .from(users)
      .where(eq(users.isActive, true))
      .orderBy(asc(users.name)),
    db.select({ id: roles.id, name: roles.name, slug: roles.slug }).from(roles).orderBy(asc(roles.id)),
    db.select({ count }).from(correctiveMaintenances).where(sql`${correctiveMaintenances.status} NOT IN ('Resolved', 'Closed')`),
    // Only the visit that is up next on each record counts; later planned visits wait their turn.
    db.select({ count }).from(preventiveMaintenances).where(sql`${preventiveMaintenances.status} != 'Completed' and ${isCurrentVisit}`),
    db.select({ count }).from(pipelineDeals).where(sql`${pipelineDeals.stage} != 'Deal Closed'`),
    db.select({ count }).from(events).where(eq(events.status, "Scheduled")),
    db
      .select({ id: solutions.id, productId: solutions.productId, name: solutions.name, status: solutions.status })
      .from(solutions)
      .orderBy(asc(solutions.name)),
    db
      .select({ id: solutionCategories.id, name: solutionCategories.name, solutionId: solutionCategories.solutionId })
      .from(solutionCategories)
      .orderBy(asc(solutionCategories.name)),
    db
      .select({ id: jobTitles.id, name: jobTitles.name, hierarchyTier: jobTitles.hierarchyTier, rank: jobTitles.rank })
      .from(jobTitles)
      .orderBy(asc(jobTitles.rank), asc(jobTitles.name)),
    db.select({ id: teams.id, name: teams.name }).from(teams).orderBy(asc(teams.name)),
  ]);

  return {
    customers: customerRows,
    partners: partnerRows,
    products: productRows,
    services: serviceRows.map((s) => ({ ...s, serviceTypes: normalizeServiceTypes(s.serviceTypes) })),
    users: userRows.map((u) => ({ ...u, updatedAt: u.updatedAt.toISOString() })),
    roles: roleRows,
    solutions: solutionRows.map((s) => ({
      ...s,
      categories: categoryRows.filter((c) => c.solutionId === s.id).map(({ id, name }) => ({ id, name })),
    })),
    jobTitles: jobTitleRows.map((j) => ({ ...j, hierarchyTier: j.hierarchyTier as JobTitleTier })),
    teams: teamRows,
    badges: {
      corrective: cmOpen[0]?.count ?? 0,
      preventive: pmOpen[0]?.count ?? 0,
      pipeline: dealOpen[0]?.count ?? 0,
      events: evtScheduled[0]?.count ?? 0,
    },
  };
}
