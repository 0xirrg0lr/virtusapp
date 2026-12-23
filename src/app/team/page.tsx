"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { DataGrid, GridPage, GridTabs, type GridColumn } from "@/components/grid/DataGrid";
import { DetailList } from "@/components/grid/DetailPane";
import { Pill } from "@/components/grid/cells";
import { RecordModal } from "@/components/RecordModal";
import { Dialog, TextButton } from "@/components/Dialog";
import { FieldLabel, FormActions, inputClass } from "@/components/FormFields";
import { AvatarUpload, UserAvatar, userAvatarUrl } from "@/components/AvatarUpload";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { cn } from "@/lib/utils";
import { JOB_TITLE_TIERS, JOB_TITLE_TIER_LABELS, type JobTitleTier } from "@/shared/constants";
import type { JobTitleRecord, PermissionDefinition, RoleItem, TeamItem, TeamMember } from "@/shared/types";

type TeamUserRow = TeamMember;
type RoleRow = RoleItem;
type PermDef = PermissionDefinition;

const HIERARCHY_SLOTS = [
  { key: "bodUserId", tier: "BOD", label: "BOD" },
  { key: "gmUserId", tier: "GM", label: "General Manager (GM)" },
  { key: "agmUserId", tier: "AGM", label: "Associate General Manager (AGM)" },
  { key: "managerUserId", tier: "Manager", label: "Manager" },
  { key: "leaderUserId", tier: "Leader", label: "Team Leader" },
] as const;

type SlotKey = (typeof HIERARCHY_SLOTS)[number]["key"];

export default function TeamRbacPage() {
  const { user, can, lookups, refreshAuth, refreshLookups } = useAuth();
  const { notify } = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<"members" | "teams" | "jobTitles" | "rolesScopes" | "groups">("members");
  const [team, setTeam] = useState<TeamUserRow[]>([]);
  const [teams, setTeams] = useState<TeamItem[]>([]);
  const [jobTitles, setJobTitles] = useState<JobTitleRecord[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [perms, setPerms] = useState<PermDef[]>([]);
  const [search, setSearch] = useState("");

  // Windows / Dialogs
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<TeamUserRow | null>(null);
  const [teamWindow, setTeamWindow] = useState<TeamItem | "new" | null>(null);
  const [jobTitleDialog, setJobTitleDialog] = useState<{ item: JobTitleRecord | null } | null>(null);
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [userForm, setUserForm] = useState({
    name: "",
    email: "",
    password: "",
    jobTitle: "",
    phone: "",
    availability: "Online",
    isActive: true,
    roleId: "",
    teamId: "",
    productIds: [] as number[],
    avatar: "",
    avatarRemoved: false,
  });

  const [teamForm, setTeamForm] = useState<{
    name: string;
    description: string;
    bodUserId: string;
    gmUserId: string;
    agmUserId: string;
    managerUserId: string;
    leaderUserId: string;
    memberIds: number[];
  }>({
    name: "",
    description: "",
    bodUserId: "",
    gmUserId: "",
    agmUserId: "",
    managerUserId: "",
    leaderUserId: "",
    memberIds: [],
  });

  const [jobTitleForm, setJobTitleForm] = useState<{ name: string; hierarchyTier: JobTitleTier }>({
    name: "",
    hierarchyTier: "Member",
  });

  const [roleForm, setRoleForm] = useState({ name: "", description: "" });

  const loadAll = useCallback(async () => {
    const [uRes, rRes, tRes, jRes] = await Promise.all([
      fetch("/api/users", { cache: "no-store" }),
      fetch("/api/roles", { cache: "no-store" }),
      fetch("/api/teams", { cache: "no-store" }),
      fetch("/api/job-titles", { cache: "no-store" }),
    ]);
    if (tRes.ok) setTeams(((await tRes.json()) as { items?: TeamItem[] }).items ?? []);
    if (jRes.ok) setJobTitles(((await jRes.json()) as { items?: JobTitleRecord[] }).items ?? []);
    if (uRes.ok) setTeam(((await uRes.json()) as { items?: TeamUserRow[] }).items ?? []);
    if (rRes.ok) {
      const rData = await rRes.json();
      setRoles(rData.items ?? []);
      setPerms(rData.availablePermissions ?? []);
    }
  }, []);

  useEffect(() => {
    if (user) void loadAll();
  }, [user, loadAll]);

  const tierByTitle = useMemo(() => {
    const map = new Map<string, { tier: JobTitleTier; rank: number }>();
    for (const jt of jobTitles) map.set(jt.name.toLowerCase(), { tier: jt.hierarchyTier, rank: jt.rank });
    return map;
  }, [jobTitles]);

  const tierOfUser = useCallback(
    (u: { jobTitle: string }): { tier: JobTitleTier; rank: number } =>
      tierByTitle.get(u.jobTitle.toLowerCase()) ?? { tier: "Member", rank: 6 },
    [tierByTitle]
  );

  const filteredUsers = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return team;
    return team.filter((u) =>
      `${u.name} ${u.email} ${u.jobTitle} ${u.department} ${u.roleName} ${u.teamName ?? ""}`.toLowerCase().includes(q)
    );
  }, [team, search]);

  // ---- Users CRUD ------------------------------------------------------------

  const openCreateUser = () => {
    setEditingUser(null);
    setUserForm({
      name: "",
      email: "",
      password: "",
      jobTitle: jobTitles.find((j) => j.name === "System Engineer")?.name ?? jobTitles[0]?.name ?? "System Engineer",
      phone: "",
      availability: "Online",
      isActive: true,
      roleId: roles[2]?.id ? String(roles[2].id) : String(roles[0]?.id ?? ""),
      teamId: "",
      productIds: [],
      avatar: "",
      avatarRemoved: false,
    });
    setUserModalOpen(true);
  };

  const openEditUser = (u: TeamUserRow) => {
    setEditingUser(u);
    setUserForm({
      name: u.name,
      email: u.email,
      password: "",
      jobTitle: u.jobTitle,
      phone: u.phone ?? "",
      availability: u.availability,
      isActive: u.isActive,
      roleId: String(u.roleId),
      teamId: u.teamId ? String(u.teamId) : "",
      productIds: u.productIds,
      avatar: "",
      avatarRemoved: false,
    });
    setUserModalOpen(true);
  };

  const saveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: userForm.name,
        jobTitle: userForm.jobTitle,
        department: userForm.jobTitle,
        phone: userForm.phone || null,
        availability: userForm.availability,
        isActive: userForm.isActive,
        roleId: Number(userForm.roleId),
        teamId: userForm.teamId ? Number(userForm.teamId) : null,
        productIds: userForm.productIds,
      };
      if (userForm.avatar) payload.avatar = userForm.avatar;
      else if (userForm.avatarRemoved) payload.avatar = null;

      if (!editingUser) {
        payload.email = userForm.email;
        payload.password = userForm.password;
      } else if (userForm.password.trim()) {
        payload.password = userForm.password.trim();
      }

      const res = await fetch(editingUser ? `/api/users/${editingUser.id}` : "/api/users", {
        method: editingUser ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "Failed to save user", "error");
        return;
      }
      notify(editingUser ? "Team member updated" : "Team member invited");
      setUserModalOpen(false);
      await Promise.all([loadAll(), refreshLookups(), refreshAuth()]);
    } finally {
      setSaving(false);
    }
  };

  const removeUser = async (u: TeamUserRow | null) => {
    if (!u) return;
    const ok = await confirm({
      title: "Delete team member",
      message: `Delete ${u.name} (${u.email})?\n\nThis cannot be undone. Tickets and records they own or are assigned to are kept, but will show no owner. To keep their history, set Account to Disabled instead.`,
      tone: "danger",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const res = await fetch(`/api/users/${u.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Failed to delete team member", "error");
      return;
    }
    notify(`${u.name} deleted`);
    setUserModalOpen(false);
    await Promise.all([loadAll(), refreshLookups()]);
  };

  // ---- Teams CRUD (Job Title Hierarchy) --------------------------------------

  const openTeam = (t: TeamItem | "new") => {
    setTeamForm(
      t === "new"
        ? {
            name: "",
            description: "",
            bodUserId: "",
            gmUserId: "",
            agmUserId: "",
            managerUserId: "",
            leaderUserId: "",
            memberIds: [],
          }
        : {
            name: t.name,
            description: t.description,
            bodUserId: t.bodUserId ? String(t.bodUserId) : "",
            gmUserId: t.gmUserId ? String(t.gmUserId) : "",
            agmUserId: t.agmUserId ? String(t.agmUserId) : "",
            managerUserId: t.managerUserId ? String(t.managerUserId) : "",
            leaderUserId: t.leaderUserId ? String(t.leaderUserId) : "",
            memberIds: t.members.map((m) => m.id),
          }
    );
    setTeamWindow(t);
  };

  const saveTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    const existing = teamWindow && teamWindow !== "new" ? teamWindow : null;
    setSaving(true);
    try {
      const payload = {
        name: teamForm.name,
        description: teamForm.description,
        bodUserId: teamForm.bodUserId ? Number(teamForm.bodUserId) : null,
        gmUserId: teamForm.gmUserId ? Number(teamForm.gmUserId) : null,
        agmUserId: teamForm.agmUserId ? Number(teamForm.agmUserId) : null,
        managerUserId: teamForm.managerUserId ? Number(teamForm.managerUserId) : null,
        leaderUserId: teamForm.leaderUserId ? Number(teamForm.leaderUserId) : null,
        memberIds: teamForm.memberIds,
      };
      const res = await fetch(existing ? `/api/teams/${existing.id}` : "/api/teams", {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save the team", "error");
        return;
      }
      notify(existing ? "Team updated" : `Team ${data.item.name} created`);
      setTeamWindow(null);
      await Promise.all([loadAll(), refreshLookups()]);
    } finally {
      setSaving(false);
    }
  };

  const removeTeam = async (t: TeamItem | null) => {
    if (!t) return;
    const ok = await confirm({
      title: "Delete team",
      message: `Delete the team "${t.name}"?${t.members.length ? `\n\nIts ${t.members.length} member(s) stay, without a team.` : ""}`,
      tone: "danger",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    const res = await fetch(`/api/teams/${t.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Failed to delete the team", "error");
      return;
    }
    notify(`Team "${t.name}" deleted`);
    setTeamWindow(null);
    await Promise.all([loadAll(), refreshLookups()]);
  };

  // ---- Job Titles CRUD -------------------------------------------------------

  const openJobTitle = (item: JobTitleRecord | null) => {
    setJobTitleForm(item ? { name: item.name, hierarchyTier: item.hierarchyTier } : { name: "", hierarchyTier: "Member" });
    setJobTitleDialog({ item });
  };

  const saveJobTitle = async () => {
    if (!jobTitleDialog) return;
    setSaving(true);
    try {
      const existing = jobTitleDialog.item;
      const res = await fetch(existing ? `/api/job-titles/${existing.id}` : "/api/job-titles", {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(jobTitleForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data.error || "Failed to save job title", "error");
        return;
      }
      notify(existing ? "Job title updated" : `Job title "${data.item.name}" added`);
      setJobTitleDialog(null);
      await Promise.all([loadAll(), refreshLookups()]);
    } finally {
      setSaving(false);
    }
  };

  const removeJobTitle = async (jt: JobTitleRecord | null) => {
    if (!jt) return;
    if (!(await confirm({ title: "Delete job title", message: `Delete the job title "${jt.name}"?`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/job-titles/${jt.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Failed to delete job title", "error");
      return;
    }
    notify(`Job title "${jt.name}" deleted`);
    await Promise.all([loadAll(), refreshLookups()]);
  };

  // ---- Roles & Scopes --------------------------------------------------------

  const removeRole = async (r: RoleRow | null) => {
    if (!r) return;
    if (!(await confirm({ title: "Delete role", message: `Delete the role "${r.name}"?\n\nThis cannot be undone.`, tone: "danger", confirmLabel: "Delete" }))) return;
    const res = await fetch(`/api/roles/${r.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify(data.error || "Failed to delete role", "error");
      return;
    }
    notify(`Role "${r.name}" deleted`);
    await loadAll();
  };

  const toggleRolePermission = async (role: RoleRow, permKey: string) => {
    if (!can("rbac:manage")) {
      notify("Only Super Admin can modify RBAC permissions", "error");
      return;
    }
    const exists = role.permissions.includes(permKey);
    const nextPerms = exists ? role.permissions.filter((p) => p !== permKey) : [...role.permissions, permKey];

    const res = await fetch(`/api/roles/${role.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ permissions: nextPerms }),
    });
    if (res.ok) {
      notify(`Updated ${role.name} permission: ${permKey}`);
      await Promise.all([loadAll(), refreshAuth()]);
    } else {
      const err = await res.json();
      notify(err.error || "Permission update blocked", "error");
    }
  };

  const createCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: roleForm.name,
          description: roleForm.description,
          permissions: ["dashboard:read"],
        }),
      });
      if (!res.ok) {
        notify("Failed to create role", "error");
        return;
      }
      notify("Custom role created");
      setRoleModalOpen(false);
      setRoleForm({ name: "", description: "" });
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  const permsByModule = useMemo(() => {
    const groups = new Map<string, PermDef[]>();
    for (const p of perms) groups.set(p.module, [...(groups.get(p.module) ?? []), p]);
    return Array.from(groups.entries());
  }, [perms]);

  const productNames = (ids: number[]) => (lookups?.products ?? []).filter((p) => ids.includes(p.id)).map((p) => p.name);

  // Build hierarchy chain summary string for a team
  const teamChain = (t: TeamItem) => {
    const steps: Array<[string, string]> = [];
    if (t.bod) steps.push(["BOD", t.bod.name]);
    if (t.gm) steps.push(["GM", t.gm.name]);
    if (t.agm) steps.push(["AGM", t.agm.name]);
    if (t.manager) steps.push(["Manager", t.manager.name]);
    if (t.leader) steps.push(["Leader", t.leader.name]);
    return steps;
  };

  const teamColumns: GridColumn<TeamItem>[] = [
    { key: "name", header: "Team", width: 180 },
    {
      key: "hierarchy",
      header: "Hierarchy (BOD → GM → AGM → Manager → Leader)",
      width: 380,
      wrap: true,
      value: (t) => teamChain(t).map(([k, v]) => `${k}: ${v}`).join(" → "),
      render: (t) => {
        const steps = teamChain(t);
        if (steps.length === 0) return <span className="text-[#6B7280]">No leadership assigned</span>;
        return (
          <div className="flex flex-wrap items-center gap-1 text-[12px]">
            {steps.map(([role, name], idx) => (
              <React.Fragment key={role}>
                {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[#9AA5B1] shrink-0" />}
                <span className="inline-flex items-center gap-1 rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[#2B3036]">
                  <span className="text-[10.5px] font-semibold text-[#1668AC]">{role}</span>
                  <span>{name}</span>
                </span>
              </React.Fragment>
            ))}
          </div>
        );
      },
    },
    { key: "count", header: "Members", width: 85, align: "right", value: (t) => t.members.length },
    {
      key: "members",
      header: "Member List",
      width: 280,
      wrap: true,
      value: (t) => t.members.map((m) => `${m.name} (${m.jobTitle})`).join(", "),
    },
  ];

  const userColumns: GridColumn<TeamUserRow>[] = [
    {
      key: "name",
      header: "Name",
      width: 210,
      render: (r) => (
        <span className="inline-flex items-center gap-2">
          <UserAvatar
            id={r.id}
            name={r.name}
            avatarColor={r.avatarColor}
            hasAvatar={r.hasAvatar}
            updatedAt={r.updatedAt}
            size="xs"
          />
          {r.name}
        </span>
      ),
    },
    { key: "email", header: "Email", width: 210 },
    { key: "jobTitle", header: "Job Title / Department", width: 210 },
    { key: "roleName", header: "Role", width: 140 },
    { key: "teamName", header: "Team", width: 140 },
    {
      key: "products",
      header: "Product Assigned",
      width: 200,
      wrap: true,
      value: (r) => productNames(r.productIds).join(", "),
    },
    { key: "availability", header: "Availability", width: 110 },
    {
      key: "isActive",
      header: "Account",
      width: 100,
      value: (r) => (r.isActive ? "Active" : "Disabled"),
      render: (r) => <Pill tone={r.isActive ? "normal" : "critical"}>{r.isActive ? "Active" : "Disabled"}</Pill>,
    },
    { key: "phone", header: "Phone", width: 140 },
  ];

  const jobTitleColumns: GridColumn<JobTitleRecord>[] = [
    { key: "name", header: "Job Title", width: 260 },
    {
      key: "hierarchyTier",
      header: "Hierarchy Level",
      width: 220,
      value: (r) => r.rank,
      render: (r) => (
        <Pill tone={r.rank <= 2 ? "done" : r.rank <= 4 ? "high" : r.rank === 5 ? "normal" : "low"}>
          {JOB_TITLE_TIER_LABELS[r.hierarchyTier]}
        </Pill>
      ),
    },
    {
      key: "members",
      header: "Members",
      width: 100,
      align: "right",
      value: (r) => team.filter((u) => u.jobTitle.toLowerCase() === r.name.toLowerCase()).length,
    },
    {
      key: "memberNames",
      header: "Assigned Users",
      width: 340,
      wrap: true,
      value: (r) =>
        team
          .filter((u) => u.jobTitle.toLowerCase() === r.name.toLowerCase())
          .map((u) => u.name)
          .join(", "),
    },
  ];

  // Groups tab: synced with Job Title (grouped by Job Title, ordered by hierarchy rank).
  type GroupRow = { id: string; jobTitle: string; tier: JobTitleTier; rank: number; members: TeamUserRow[] };
  const groups: GroupRow[] = useMemo(() => {
    const map = new Map<string, GroupRow>();
    // Seed with all defined Job Titles so every group is visible in hierarchy order.
    for (const jt of jobTitles) {
      map.set(jt.name.toLowerCase(), {
        id: jt.name,
        jobTitle: jt.name,
        tier: jt.hierarchyTier,
        rank: jt.rank,
        members: [],
      });
    }
    for (const u of team) {
      const title = u.jobTitle?.trim() || "Unassigned";
      const key = title.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.members.push(u);
      } else {
        const info = tierOfUser(u);
        map.set(key, { id: title, jobTitle: title, tier: info.tier, rank: info.rank, members: [u] });
      }
    }
    const q = search.toLowerCase().trim();
    return [...map.values()]
      .sort((a, b) => a.rank - b.rank || a.jobTitle.localeCompare(b.jobTitle))
      .filter((g) => !q || `${g.jobTitle} ${JOB_TITLE_TIER_LABELS[g.tier]} ${g.members.map((m) => m.name).join(" ")}`.toLowerCase().includes(q));
  }, [jobTitles, team, search, tierOfUser]);

  const groupColumns: GridColumn<GroupRow>[] = [
    { key: "jobTitle", header: "Group (Job Title / Department)", width: 240 },
    {
      key: "tier",
      header: "Hierarchy Tier",
      width: 190,
      value: (g) => g.rank,
      render: (g) => (
        <Pill tone={g.rank <= 2 ? "done" : g.rank <= 4 ? "high" : g.rank === 5 ? "normal" : "low"}>
          {JOB_TITLE_TIER_LABELS[g.tier]}
        </Pill>
      ),
    },
    { key: "count", header: "Members", width: 90, align: "right", value: (g) => g.members.length },
    { key: "active", header: "Active", width: 90, align: "right", value: (g) => g.members.filter((m) => m.isActive).length },
    { key: "roles", header: "Roles", width: 220, value: (g) => [...new Set(g.members.map((m) => m.roleName))].join(", ") || "—" },
    { key: "names", header: "Members", width: 340, wrap: true, value: (g) => g.members.map((m) => m.name).join(", ") || "—" },
  ];

  // Job title dropdown options (ensure an existing user's legacy title always appears too).
  const jobTitleOptions = useMemo(() => {
    const names = jobTitles.map((j) => j.name);
    if (userForm.jobTitle && !names.some((n) => n.toLowerCase() === userForm.jobTitle.toLowerCase())) {
      return [userForm.jobTitle, ...names];
    }
    return names;
  }, [jobTitles, userForm.jobTitle]);

  // Helper to partition users by matching Job Title hierarchy tier for Team dropdowns.
  const usersForTier = (tier: JobTitleTier) => {
    const active = team.filter((u) => u.isActive);
    const matching = active.filter((u) => tierOfUser(u).tier === tier);
    const others = active.filter((u) => tierOfUser(u).tier !== tier);
    return { matching, others };
  };

  const memberCandidates = useMemo(() => {
    const active = team.filter((u) => u.isActive);
    const primary = active.filter((u) => tierOfUser(u).tier === "Member");
    const others = active.filter((u) => tierOfUser(u).tier !== "Member");
    return [...primary, ...others];
  }, [team, tierOfUser]);

  return (
    <AppShell>
      <GridPage>
        <h1 className="text-[22px] font-bold text-[#2B3036]">User Management</h1>
        <GridTabs
          tabs={[
            { key: "members", label: "Members" },
            { key: "teams", label: "Teams" },
            { key: "jobTitles", label: "Job Titles" },
            { key: "rolesScopes", label: "Roles & Scopes" },
            { key: "groups", label: "Groups" },
          ]}
          value={tab}
          onChange={setTab}
        />

        {tab === "members" && (
          <DataGrid
            key="members"
            title="Members"
            columns={userColumns}
            rows={filteredUsers}
            getRowId={(r) => r.id}
            exportName="team-members"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search member, job title, role, team..."
            onRefresh={() => void loadAll()}
            onOpen={(r) => openEditUser(r)}
            rowTone={(r) => (!r.isActive ? "critical" : undefined)}
            actions={[
              { label: "New", onClick: openCreateUser, hidden: !can("users:manage") },
              { label: "Open", needsSelection: true, onClick: (r) => r && openEditUser(r) },
              {
                label: "Delete",
                tone: "danger",
                hidden: !can("users:manage"),
                enabledFor: (r) => r.id !== user?.id,
                onClick: (r) => void removeUser(r),
              },
            ]}
            detail={(r) => (
              <DetailList
                items={[
                  ["Name", r.name],
                  ["Email", r.email],
                  ["Phone", r.phone],
                  ["Job Title / Department", r.jobTitle],
                  ["Role", r.roleName],
                  ["Team", r.teamName],
                  ["Product Assigned", productNames(r.productIds).join(", ")],
                ]}
              />
            )}
          />
        )}

        {tab === "teams" && (
          <DataGrid
            key="teams"
            title="Teams"
            columns={teamColumns}
            rows={teams.filter((t) =>
              `${t.name} ${t.description} ${teamChain(t).map(([, n]) => n).join(" ")} ${t.members.map((m) => m.name).join(" ")}`
                .toLowerCase()
                .includes(search.toLowerCase())
            )}
            getRowId={(t) => t.id}
            exportName="teams"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search teams, leaders or members..."
            onRefresh={() => void loadAll()}
            onOpen={(t) => can("users:manage") && openTeam(t)}
            actions={[
              { label: "New", onClick: () => openTeam("new"), hidden: !can("users:manage") },
              { label: "Edit", needsSelection: true, hidden: !can("users:manage"), onClick: (t) => t && openTeam(t) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("users:manage"), onClick: (t) => void removeTeam(t) },
            ]}
            detail={(t) => (
              <DetailList
                items={[
                  ["Team", t.name],
                  ["Description", t.description || "—"],
                  ["BOD", t.bod ? `${t.bod.name} (${t.bod.jobTitle})` : "—"],
                  ["General Manager (GM)", t.gm ? `${t.gm.name} (${t.gm.jobTitle})` : "—"],
                  ["Associate GM (AGM)", t.agm ? `${t.agm.name} (${t.agm.jobTitle})` : "—"],
                  ["Manager", t.manager ? `${t.manager.name} (${t.manager.jobTitle})` : "—"],
                  ["Team Leader", t.leader ? `${t.leader.name} (${t.leader.jobTitle})` : "—"],
                  ["Members", t.members.map((m) => `${m.name} (${m.jobTitle})`).join(", ") || "—"],
                ]}
              />
            )}
            emptyMessage="No teams yet. Create a team with its BOD → GM → AGM → Manager → Leader → Members hierarchy."
          />
        )}

        {tab === "jobTitles" && (
          <DataGrid
            key="jobTitles"
            title="Job Titles"
            columns={jobTitleColumns}
            rows={jobTitles.filter((j) => `${j.name} ${JOB_TITLE_TIER_LABELS[j.hierarchyTier]}`.toLowerCase().includes(search.toLowerCase()))}
            getRowId={(r) => r.id}
            exportName="job-titles"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search job title or hierarchy tier..."
            onRefresh={() => void loadAll()}
            onOpen={(r) => can("users:manage") && openJobTitle(r)}
            actions={[
              { label: "New", onClick: () => openJobTitle(null), hidden: !can("users:manage") },
              { label: "Edit", needsSelection: true, hidden: !can("users:manage"), onClick: (r) => r && openJobTitle(r) },
              { label: "Delete", needsSelection: true, tone: "danger", hidden: !can("users:manage"), onClick: (r) => void removeJobTitle(r) },
            ]}
          />
        )}

        {tab === "rolesScopes" && (
          <div className="space-y-4">
            {/* Compact Roles summary strip with New / Delete */}
            <section className="bg-white border border-[#D9DEE3] rounded-lg overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#E9ECEF]">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#2B3036]">Roles &amp; Scopes</h2>
                  <p className="text-[12px] text-[#6B7280]">
                    {can("rbac:manage")
                      ? "Manage roles and click any checkbox in the permission matrix below to grant or revoke scopes."
                      : "Read-only. Super Admin can create roles and modify permissions."}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {can("rbac:manage") && (
                    <button
                      type="button"
                      onClick={() => setRoleModalOpen(true)}
                      className="h-8 px-3 rounded-md bg-[#1668AC] hover:bg-[#0F4F86] text-white text-[12px] font-semibold uppercase tracking-[0.02em]"
                    >
                      New Role
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="h-8 px-2.5 rounded-md text-[12px] font-semibold uppercase tracking-[0.02em] text-[#1668AC] hover:bg-[#EDF2F6]"
                  >
                    Refresh
                  </button>
                </div>
              </div>

              {/* Roles overview cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#E9ECEF] border-b border-[#D9DEE3] bg-[#FAFBFD]">
                {roles.map((r) => (
                  <div key={r.id} className="px-4 py-3 flex flex-col justify-between gap-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#2B3036] truncate">{r.name}</div>
                        <div className="text-[11px] text-[#6B7280] line-clamp-2">{r.description || "Custom role"}</div>
                      </div>
                      {can("rbac:manage") && !r.isSystem && (
                        <button
                          type="button"
                          onClick={() => void removeRole(r)}
                          aria-label={`Delete role ${r.name}`}
                          className="p-1 text-[#B42318] hover:bg-[#FEF2F2] rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11.5px] text-[#4B5563] pt-1">
                      <span>{r.memberCount} member{r.memberCount === 1 ? "" : "s"}</span>
                      <span className="font-medium text-[#1668AC]">{r.permissions.length} scopes</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Interactive Scopes Permission Matrix */}
              <div className="overflow-auto max-h-[calc(100vh-300px)]">
                <table className="w-full text-left text-[13px] text-[#2B3036] border-collapse">
                  <thead>
                    <tr>
                      <th className="sticky top-0 z-10 bg-white px-3 h-12 font-semibold border-b border-[#D9DEE3] min-w-[260px]">
                        Permission
                      </th>
                      {roles.map((r) => (
                        <th key={r.id} className="sticky top-0 z-10 bg-white px-3 h-12 text-center font-semibold border-b border-[#D9DEE3] whitespace-nowrap">
                          <div>{r.name}</div>
                          <div className="text-[11px] font-normal text-[#6B7280]">{r.memberCount} member(s)</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {permsByModule.map(([mod, list]) => (
                      <React.Fragment key={mod}>
                        <tr className="bg-[#EEF1F4]">
                          <td colSpan={roles.length + 1} className="px-3 py-1.5 text-[12px] font-semibold text-[#4B5563]">
                            {mod}
                          </td>
                        </tr>
                        {list.map((p, i) => (
                          <tr key={p.key} className={i % 2 === 1 ? "bg-[#F6F7F8]" : "bg-white"}>
                            <td className="px-3 py-2">
                              <div>{p.label}</div>
                              <div className="font-mono text-[11px] text-[#6B7280]">{p.key}</div>
                            </td>
                            {roles.map((role) => {
                              const active = role.permissions.includes(p.key);
                              return (
                                <td key={role.id} className="px-3 py-2 text-center">
                                  <button
                                    type="button"
                                    disabled={!can("rbac:manage")}
                                    onClick={() => void toggleRolePermission(role, p.key)}
                                    aria-pressed={active}
                                    aria-label={`${active ? "Revoke" : "Grant"} ${p.key} for ${role.name}`}
                                    className={cn(
                                      "w-5 h-5 rounded inline-flex items-center justify-center border",
                                      active ? "bg-[#1668AC] border-[#1668AC] text-white" : "bg-white border-[#B7C0C9] text-transparent hover:border-[#1668AC]",
                                      !can("rbac:manage") && "cursor-default"
                                    )}
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {tab === "groups" && (
          <DataGrid
            key="groups"
            title="Groups (by Job Title)"
            columns={groupColumns}
            rows={groups}
            getRowId={(g) => g.id}
            exportName="groups"
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search job title group or members..."
            onRefresh={() => void loadAll()}
            detail={(g) => (
              <DetailList
                items={
                  g.members.length
                    ? g.members.map((m) => [m.name, `${m.roleName}${m.teamName ? ` · ${m.teamName}` : ""}${m.isActive ? "" : " · Disabled"}`] as [string, string])
                    : [["Members", "No users with this job title yet"]]
                }
              />
            )}
          />
        )}
      </GridPage>

      {/* User Modal */}
      <RecordModal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={editingUser ? editingUser.name : "Add Team Member"}
        subtitle={editingUser?.email}
        showComments={false}
        canDelete={Boolean(editingUser && can("users:manage") && editingUser.id !== user?.id)}
        onDelete={() => removeUser(editingUser)}
      >
        <form onSubmit={saveUser} className="space-y-4">
          <AvatarUpload
            name={userForm.name || editingUser?.name || ""}
            avatarColor={editingUser?.avatarColor}
            value={userForm.avatar}
            savedUrl={editingUser?.hasAvatar ? userAvatarUrl(editingUser.id, editingUser.updatedAt) : null}
            removed={userForm.avatarRemoved}
            disabled={!can("users:manage")}
            onChange={(avatar) => setUserForm((f) => ({ ...f, avatar, avatarRemoved: false }))}
            onRemove={() => setUserForm((f) => ({ ...f, avatar: "", avatarRemoved: true }))}
            onError={(msg) => notify(msg, "error")}
          />
          <FieldLabel label="Full Name" required>
            <input
              type="text"
              required
              disabled={!can("users:manage")}
              value={userForm.name}
              onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>
          {!editingUser && (
            <FieldLabel label="Work Email" required>
              <input
                type="email"
                required
                value={userForm.email}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
          )}
          {can("users:manage") && (
            <FieldLabel label={editingUser ? "Reset Password (leave blank to keep)" : "Initial Password"} required={!editingUser}>
              <input
                type="password"
                required={!editingUser}
                minLength={6}
                value={userForm.password}
                onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel label="Job Title" required>
              <select
                required
                disabled={!can("users:manage")}
                value={userForm.jobTitle}
                onChange={(e) => setUserForm({ ...userForm, jobTitle: e.target.value })}
                className={inputClass}
              >
                <option value="">— Select job title —</option>
                {jobTitleOptions.map((title) => (
                  <option key={title} value={title}>
                    {title}
                  </option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="Department / Group (synced with Job Title)">
              <input
                type="text"
                value={userForm.jobTitle}
                disabled
                className={`${inputClass} bg-[#F6F7F8] text-[#6B7280]`}
              />
            </FieldLabel>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel label="RBAC Role" required>
              <select
                required
                disabled={!can("users:manage")}
                value={userForm.roleId}
                onChange={(e) => setUserForm({ ...userForm, roleId: e.target.value })}
                className={inputClass}
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </FieldLabel>
            <FieldLabel label="Team">
              <select
                disabled={!can("users:manage")}
                value={userForm.teamId}
                onChange={(e) => setUserForm({ ...userForm, teamId: e.target.value })}
                className={inputClass}
              >
                <option value="">— No team —</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </FieldLabel>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldLabel label="Phone">
              <input
                type="text"
                disabled={!can("users:manage")}
                value={userForm.phone}
                onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })}
                className={inputClass}
              />
            </FieldLabel>
            <FieldLabel label="Availability">
              <select
                disabled={!can("users:manage")}
                value={userForm.availability}
                onChange={(e) => setUserForm({ ...userForm, availability: e.target.value })}
                className={inputClass}
              >
                <option value="Online">Online</option>
                <option value="On Duty">On Duty</option>
                <option value="Away">Away</option>
                <option value="Offline">Offline</option>
              </select>
            </FieldLabel>
          </div>
          <fieldset disabled={!can("users:manage")}>
            <legend className="text-[12.5px] font-semibold text-[#2B3036] mb-1">Product Assigned</legend>
            <p className="text-[12px] text-[#6B7280] mb-2">Their Dashboard shows the targets of these products.</p>
            {(lookups?.products ?? []).length === 0 ? (
              <p className="text-[12.5px] text-[#6B7280]">No products yet: add them in Products &amp; Solutions.</p>
            ) : (
              <div className="max-h-44 overflow-auto rounded-md border border-[#D9DEE3] divide-y divide-[#EEF1F4]">
                {(lookups?.products ?? []).map((p) => {
                  const checked = userForm.productIds.includes(p.id);
                  return (
                    <label key={p.id} className="flex items-center gap-2 px-3 py-1.5 text-[13px] text-[#2B3036] hover:bg-[#F6F7F8]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setUserForm({
                            ...userForm,
                            productIds: checked ? userForm.productIds.filter((id) => id !== p.id) : [...userForm.productIds, p.id],
                          })
                        }
                      />
                      <span className="flex-1 truncate">{p.name}</span>
                      {p.status !== "Active" && <span className="text-[11px] text-[#9F1C1C]">{p.status}</span>}
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-[13px] text-[#2B3036]">
            <input
              type="checkbox"
              disabled={!can("users:manage")}
              checked={userForm.isActive}
              onChange={(e) => setUserForm({ ...userForm, isActive: e.target.checked })}
            />
            Account Active
          </label>
          {can("users:manage") && <FormActions onCancel={() => setUserModalOpen(false)} saving={saving} />}
        </form>
      </RecordModal>

      {/* Team window (Job Title Hierarchy: BOD → GM → AGM → Manager → Team Leader → Members) */}
      <RecordModal
        open={teamWindow !== null}
        onClose={() => setTeamWindow(null)}
        title={teamWindow && teamWindow !== "new" ? teamWindow.name : "New Team"}
        canDelete={Boolean(teamWindow && teamWindow !== "new" && can("users:manage"))}
        onDelete={() => {
          if (teamWindow && teamWindow !== "new") void removeTeam(teamWindow);
        }}
        showComments={false}
      >
        <form onSubmit={saveTeam} className="space-y-4">
          <FieldLabel label="Team Name" required>
            <input
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={teamForm.name}
              onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
              className={inputClass}
              placeholder="e.g. Managed Services Team"
            />
          </FieldLabel>
          <FieldLabel label="Description">
            <textarea
              rows={2}
              value={teamForm.description}
              onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })}
              className={inputClass}
            />
          </FieldLabel>

          <fieldset className="space-y-3 rounded-md border border-[#C9D0D7] p-3.5">
            <legend className="px-1 text-[12px] font-semibold text-[#2B3036]">
              Team Hierarchy (BOD → GM → AGM → Manager → Team Leader → Members)
            </legend>
            <p className="text-[12px] text-[#6B7280]">
              Users matching each Job Title hierarchy level appear first in each slot.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {HIERARCHY_SLOTS.map(({ key, tier, label }) => {
                const { matching, others } = usersForTier(tier);
                return (
                  <FieldLabel key={key} label={label}>
                    <select
                      value={teamForm[key as SlotKey]}
                      onChange={(e) => setTeamForm({ ...teamForm, [key]: e.target.value })}
                      className={inputClass}
                    >
                      <option value="">— Unassigned —</option>
                      {matching.length > 0 && (
                        <optgroup label={`${label} (by Job Title)`}>
                          {matching.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} — {u.jobTitle}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {others.length > 0 && (
                        <optgroup label="Other active users">
                          {others.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} — {u.jobTitle}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </FieldLabel>
                );
              })}
            </div>

            <div className="pt-1">
              <div className="text-[12px] font-medium text-[#4B5563] mb-1.5">
                Members ({teamForm.memberIds.length} selected)
              </div>
              {memberCandidates.length === 0 ? (
                <p className="text-[12.5px] text-[#6B7280]">No active users available yet.</p>
              ) : (
                <div className="max-h-48 overflow-auto rounded-md border border-[#D9DEE3] divide-y divide-[#EEF1F4] bg-white">
                  {memberCandidates.map((u) => {
                    const checked = teamForm.memberIds.includes(u.id);
                    return (
                      <label key={u.id} className="flex items-center gap-2.5 px-3 py-1.5 text-[13px] text-[#2B3036] hover:bg-[#F6F7F8]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setTeamForm({
                              ...teamForm,
                              memberIds: checked ? teamForm.memberIds.filter((id) => id !== u.id) : [...teamForm.memberIds, u.id],
                            })
                          }
                        />
                        <UserAvatar id={u.id} name={u.name} avatarColor={u.avatarColor} hasAvatar={u.hasAvatar} updatedAt={u.updatedAt} size="xs" />
                        <span className="flex-1 truncate">{u.name}</span>
                        <span className="text-[11.5px] text-[#6B7280]">{u.jobTitle}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </fieldset>

          <FormActions onCancel={() => setTeamWindow(null)} saving={saving} />
        </form>
      </RecordModal>

      {/* Job Title Dialog */}
      <Dialog
        open={jobTitleDialog !== null}
        title={jobTitleDialog?.item ? "Edit Job Title" : "New Job Title"}
        onClose={() => setJobTitleDialog(null)}
        footer={
          <>
            <TextButton onClick={() => setJobTitleDialog(null)}>Cancel</TextButton>
            <TextButton
              tone="primary"
              disabled={saving || jobTitleForm.name.trim().length < 2}
              onClick={() => void saveJobTitle()}
            >
              {saving ? "Saving..." : "Save"}
            </TextButton>
          </>
        }
      >
        <div className="space-y-3">
          <FieldLabel label="Job Title Name" required>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={jobTitleForm.name}
              onChange={(e) => setJobTitleForm({ ...jobTitleForm, name: e.target.value })}
              placeholder="e.g. Senior System Engineer"
              className={inputClass}
            />
          </FieldLabel>
          <FieldLabel label="Hierarchy Level" required>
            <select
              value={jobTitleForm.hierarchyTier}
              onChange={(e) => setJobTitleForm({ ...jobTitleForm, hierarchyTier: e.target.value as JobTitleTier })}
              className={inputClass}
            >
              {JOB_TITLE_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {JOB_TITLE_TIER_LABELS[tier]}
                </option>
              ))}
            </select>
          </FieldLabel>
          <p className="text-[12px] text-[#6B7280]">
            Hierarchy level determines where this Job Title fits in the Team structure (BOD → GM → AGM → Manager → Team Leader → Member) and Group ordering.
          </p>
        </div>
      </Dialog>

      {/* New Custom Role Modal */}
      <RecordModal
        open={roleModalOpen}
        onClose={() => setRoleModalOpen(false)}
        title="Create Custom RBAC Role"
        showComments={false}
      >
        <form onSubmit={createCustomRole} className="space-y-4">
          <FieldLabel label="Role Name" required>
            <input
              type="text"
              required
              value={roleForm.name}
              onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
              placeholder="e.g. NOC Shift Supervisor"
              className={inputClass}
            />
          </FieldLabel>
          <FieldLabel label="Description">
            <textarea
              rows={3}
              value={roleForm.description}
              onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
              placeholder="Role responsibilities and access boundaries"
              className={inputClass}
            />
          </FieldLabel>
          <FormActions onCancel={() => setRoleModalOpen(false)} saving={saving} submitLabel="Create Role" />
        </form>
      </RecordModal>
    </AppShell>
  );
}
