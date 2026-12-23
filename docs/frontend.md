# Frontend

Every page is a client component (`"use client"`) rendered inside `AppShell`. Data comes from
`fetch("/api/...", { cache: "no-store" })`; there is no client-side data library. Types come from
`@/shared/types` and request shapes from `@/shared/schemas`.

## Provider tree (`src/app/layout.tsx`)

```
<ToastProvider>            useToast().notify(message, tone)
  <ConfirmProvider>        useConfirm()({ title, message, confirmLabel, tone }) → Promise<boolean>
    <AuthProvider>         useAuth(): user, can(), lookups, refreshLookups(), logout(), idleTimeoutMinutes, expireSession()
      {page}
      <SessionTimeout/>    idle sign-out + keep-alive (see Users, Roles & Sessions)
```

Fonts: Inter (`--font-sans`) and JetBrains Mono (`--font-mono`) via `next/font/google`.

### Look: corner radius
Everything except the login page (which has its own design) uses slightly rounded shapes:

| Shape | Tailwind | Examples |
|---|---|---|
| Controls | `rounded-md` (6 px) | inputs, selects, buttons, grid toolbar / pager buttons, notes and info boxes |
| Panels | `rounded-lg` (8 px) | page sections, `DataGrid` (page variant), dashboard cards and KPI strip, settings / report cards, full-page `RecordModal`, `Dialog`, menus, toasts |
| Tabs | `rounded-t-md`, active indicator `rounded-t-full` | `GridTabs`, `RecordTabs` |

Panels clip their content with `overflow-hidden` only where nothing inside is sticky or pops out: the record
page sections, the CM report editor's main sections and non-flush `ChartCard`s (bar tooltips) are left
unclipped. Use `rounded-md` / `rounded-lg` for new UI rather than `rounded-sm` or square corners.

### `AuthProvider`
- On mount: `GET /api/auth/me`, then `GET /api/lookups` (dropdown data + sidebar badges).
- Wraps `window.fetch` to catch any 401 from `/api/*` (except login/me) → toast "Your session has expired",
  clear the user.
- Redirects to `/login?next=<current path>` when there is no user (plain `/login` after a manual logout).
- `can(permission)` checks the user's permission list (UI only — the API enforces).

## Pages

| Route | File | Main API calls | Sidebar permission |
|---|---|---|---|
| `/login` | `app/login/page.tsx` (centered `/images/login-hero.jpg` background) | `POST /api/auth/login` | public |
| `/` Dashboard | `app/page.tsx` | `GET /api/dashboard` | `dashboard:read` |
| `/corrective` | `app/corrective/page.tsx` | `GET …/corrective/records` | `maintenance:read` |
| `/corrective/[id]` | `app/corrective/[id]/page.tsx` → `RecordPage kind="corrective"` | `GET …/corrective/records/:id` + ticket endpoints | |
| `/corrective/[id]/report/[ticketId]` | → `CmReportEditor` | `…/:ticketId/report*`, report-template | |
| `/preventive` | `app/preventive/page.tsx` | `GET …/preventive/records` | `maintenance:read` |
| `/preventive/[id]` | → `RecordPage kind="preventive"` | `GET …/preventive/records/:id` + visit endpoints | |
| `/pipeline` | `app/pipeline/page.tsx` | `/api/pipeline` | `pipeline:read` |
| `/implementations` | `app/implementations/page.tsx` | `/api/implementations`, `/go-live` | `delivery:read` |
| `/poc` | `app/poc/page.tsx` | `/api/poc`, `/decide` | `delivery:read` |
| `/customers` | `app/customers/page.tsx` | `/api/customers`, `/api/partners` | `customers:read` |
| `/services` | `app/services/page.tsx` | `/api/services` | `services:read` |
| `/products` | `app/products/page.tsx` (tabs Products, Solutions, Targets) | `/api/products`, `/api/solutions`, `/api/product-targets` | `products:read` |
| `/events` | `app/events/page.tsx` (tabs Schedules, Outbox) | `/api/events`, `/api/events/process` | `events:read` |
| `/reports` | `app/reports/page.tsx` | `/api/reports` | `reports:read` |
| `/team` | `app/team/page.tsx` (Members, Teams, Job Titles, Roles & Scopes, Groups) | `/api/users`, `/api/roles`, `/api/teams`, `/api/job-titles` | `users:read` |
| `/settings` | `app/settings/page.tsx` | `/api/settings` | `settings:manage` |
| `/recycle-bin` | `app/recycle-bin/page.tsx` | `/api/recycle-bin` | any `*:delete` |
| `/profile` | `app/profile/page.tsx` | `/api/profile`, `/api/profile/password` | any (user menu) |

The sidebar (`AppShell.tsx`) is one work group plus an *Administration* group (User Management, Settings,
Recycle Bin). It can be collapsed (`localStorage["virtus.sidebarCollapsed"]`) and becomes a drawer below
1024 px with a matching white header strip showing the Virtus logo (`/images/virtus-logo-full.png`) and close
button above the navy navigation list. The top bar holds the Virtus logo, notification bell, and user menu
(Profile, Sign out).

## Shared UI components

### `DataGrid` (`components/grid/DataGrid.tsx`)
The service-desk table used by every list.

| Prop | Purpose |
|---|---|
| `columns: GridColumn<T>[]` | `{ key, header, width?, render?, value?, align?, wrap? }` — `value` drives sorting and CSV. |
| `rows`, `getRowId` | Data. |
| `actions: GridAction<T>[]` | Toolbar buttons: `needsSelection`, `enabledFor(row)`, `hidden`, `active` (toggle), `tone: "danger"`. |
| `filters` | Extra controls (`GridSelect`) on the toolbar. |
| `search`, `onSearchChange` | Search box. |
| `onOpen` | Double-click a row. |
| `detail(row)` | Read-only panel under the grid for the selected row (`DetailList`). |
| `rowTone(row)` | `"critical"` highlights a row. |
| `exportName` | Enables client-side CSV export of the sorted rows. |
| `variant` | `page` (title, toolbar, pager, page size), `panel` (actions only), `embedded` (table only). |

Features: click-to-sort and a **Multisort** dialog (several sort keys), pager with page size, loading
skeleton/progress bar, refresh button. Also exports `GridPage` (page wrapper), `GridSelect`, `GridTabs`.

Cells (`grid/cells.tsx`): `Pill` (status badge), `severityTone`, `SERVICE_STATUS_TONE` (Active / Expiring
Soon / Expired / Closed), `RECORD_STATUS_TONE` (OnGoing / BAST / PO/Closed), `SegmentProgress`,
`stageRatio`, `Mono`.

### `RecordModal`
A record opened from a list (new or existing) shows as a **full page**, like the Corrective / Preventive
record pages: it fills the content area beside the sidebar and under the top bar (`fixed`, `top-14`,
`lg:left-[var(--shell-left)]`, where `AppShell` sets `--shell-left` to the sidebar width, `z-[25]`: above
the page and the sidebar, below the top bar and its menus). The page behind it doesn't scroll while it is
open. The header has a back link named after the sidebar entry (`ShellContext`, e.g. "← Service Numbers"),
the title (with optional `titleBadge`, e.g. the Service Number status pill), code subtitle, and Close (record
deletion is kept in the list `DataGrid` toolbar with confirmation — there is no Trash icon in detail modal
headers); the body scrolls with the form's Save bar sticky at its bottom.
- `entityType` + `entityId` + `showComments` (default true) → comments thread below the form.
- Tracks unsaved edits (any input inside, except `[data-ignore-dirty]`) and asks before closing; **Esc**,
  the back link, Close, and a sidebar / top-bar link to the same page (`SHELL_NAVIGATE_EVENT` from
  `AppShell`) all close it through that check. Passing `cleanKey` clears the unsaved-changes guard immediately
  after a successful save when the modal stays open (e.g. Products, Solutions, Customers, Business Partners).

Small prompts stay small: `Dialog` (confirmations, unsaved changes, Multisort, ticket count, Update Ticket,
Go-Live, Decide, New target, New Note, session warning). `Dialog` renders into `document.body` (portal), so
one opened from a full-page record still covers the whole screen.

Implementations and POC pass `showComments={false}` and show `ActivityHistory` instead; the team member
editor has neither; Pipeline and Customers use the comments thread.

### Dialogs, confirmations, toasts
- `Dialog` / `TextButton` (`components/Dialog.tsx`): small modal; maintains a stack so Esc closes only the
  newest dialog.
- `useConfirm()` replaces `window.confirm` with a centered dialog (`tone: "danger"` for deletes).
- `useToast().notify(msg, "success" | "error" | …)`.

### Forms
`FormFields.tsx`: `FieldLabel`, `inputClass`, `FormActions`. `MoneyInput`: Rupiah text box with thousand
separators (`15.000.000`), digits only, no spinner, wheel-safe.

`LogoUpload.tsx`: reusable logo box used for Customer Logo (required) and Product Logo (optional, with Remove). `logoFromFile()` opens any picture the browser can read (PNG, JPEG, WebP, SVG, GIF), auto-trims empty outer margins, and centers it onto a fixed **600 × 240 px** PNG data URL (JPEG on white if the PNG exceeds `MAX_LOGO_CHARS`).

`AvatarUpload.tsx`: reusable user profile picture uploader (`avatarFromFile()` center-crops to square **256 × 256 px**) and `UserAvatar` circular avatar badge (photo when present, colored initials fallback) used in `AppShell`, User Management, and Profile Settings.

### Service Number window (`components/services/ServiceWindow.tsx`)
The register / edit form of a Service Number in a `RecordModal`, with its own save logic
(`POST /api/services` or `PATCH /api/services/:id`). Props: `open`, `service` (null = new),
`suggestedNumber`, `onClose`, `onSaved`. Displays the live **Status** pill next to the Service Name in the
header (`titleBadge`), keeps **Service Number** grayed out (read-only, auto-generated), arranges the core fields
into a 3-column grid (`Service Number / PID / Customer / Partner` · `Product / Solution / License Type / License Qty` ·
`Start Date / End Date / Recog / Recog Date`) above `Service Name`, `Service Type`, conditional `SLA Tier` & `CM Option`
(shown only when `Maintenance → Corrective` is checked), and `Price Service`. At the bottom (`data-ignore-dirty`),
automatically generates separate **Implementation**, **Corrective**, and/or **Preventive** tabs matching the
checked Service Types, each displaying linked records from `GET /api/services/:id/linked`. Used by the Service
Numbers page and, opened from a record's General Info, as a full page over that record (closing it returns to the
record), so both always show the same form.

### Records & history
- `records/ActivityHistory.tsx`: timeline grid for an entity (`GET /api/activities`), add note, delete own note.
- `useOpenFromLink(items, open)`: handles `?open=<id>` deep links and the `vms:open-record` event from the bell.

### Maintenance record UI (`components/maintenance/`)
| Component | Role |
|---|---|
| `RecordPage` | Full page for one Corrective/Preventive record: header (with the record Status pill), `RecordTabs` (`General Info`, `CM k`/`Preventive k`, locked tabs greyed), `?tab=` in the URL, `?open=<item id>` jumps to that item's tab. |
| `RecordTabs`, `LockedNotice` | Tab strip and the "locked until …" message. |
| `GeneralInfo` | Read-only service info; the Service Number opens `ServiceWindow` over the record (save → `onChanged` reloads the record); record **Status** and **Date**; the **BAST** button (top right; confirm → `POST …/records/:id/bast`, disabled once the record is not OnGoing); finished tickets with CM report download. |
| `CorrectiveTicketPanel` | One CM tab: log form, ticket-count dialog, Update Ticket, Resolved (→ report page), Close/Reopen inline, delete, SLA countdown, `ActivityHistory`. Exports `correctiveTabs`, `reportPagePath`, `reportPdfPath`. |
| `PreventiveVisitPanel` | One Preventive tab: visit form, checklist, Complete visit (warns about unticked steps, optional customer email), `ActivityHistory`. |
| `CmReportEditor` | The CM report page (below). |

### Dashboard components (`components/dashboard/`)
`KpiStrip`, `ChartCard` (+ `Legend`, `EmptyChart`), `GroupedBarChart`, `StackedBarChart`, `DonutChart`,
`TargetsPanel`, `chartUtils` (`SERIES` palette, `INK`, `niceTicks`, `compactNumber`). Charts are hand-drawn
SVG — no chart library.

### Products (`components/products/targets.tsx`)
`percentOf`, `Achievement` (progress bar), `TargetDialog` (create/edit a target; defaults to the whole year).

## CM report editor bridge

`CmReportEditor` hosts `src/report/cm-report.html` in an iframe
(`/api/maintenance/corrective/report-template?storage=off&toolbar=off`) and talks to it with
`postMessage` (same origin):

| Direction | Message | Use |
|---|---|---|
| app → frame | `cm:setData { data }` | Load the saved draft or the prefill. |
| app → frame | `cm:getData` → frame replies `cm:data { data }` | Read the current data before Confirm. |
| app → frame | `cm:setLocked { keys }` | Lock fixed template text (`CM_FIXED_FIELDS`). |
| app → frame | `cm:setEditable { value }` | Read-only when not editable (Closed / locked / no permission). |
| app → frame | `cm:guides { value }` | Outline editable fields. |
| app → frame | `cm:highlight { targets }`, `cm:focus { target }` | Mark missing values red, scroll to one. |
| frame → app | `cm:ready` | Frame loaded. |
| frame → app | `cm:change { data }` | After every edit (debounced) → autosave `PUT …/report` after 2.5 s. |
| frame → app | `cm:activity` | At most every 15 s while typing → handled by `SessionTimeout`, counts as session activity. |

The side panel shows save state, a *Show fields / Hide fields* toggle (`cm:guides`), the **What to fill in**
checklist (`cmChecklist`), *notify customer*, **Confirm**, and a download of the last confirmed PDF. Confirm → on success downloads the PDF and returns to the
ticket's CM tab; on 400 it highlights `details.problems`.

## Styling conventions

- Tailwind utility classes with literal hex colours: navy shell, `#FF2224` brand accent, `#1668AC` links and
  primary actions, `#D9DEE3` borders, `#2B3036` headings.
- Grid toolbar buttons are uppercase, 12.5 px, semibold.
- Money always through `formatCurrency` / `MoneyInput`; dates through `formatDate` (calendar days, UTC) or
  `formatDateTime` (local time).
