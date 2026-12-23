# VirtusMS — Management Service Team Platform

Full-stack operational workspace for Managed Service Teams, powered by **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **Drizzle ORM**, and **PostgreSQL**.

> **Developer documentation** lives in [`docs/`](docs/README.md): feature rules, architecture, data model, API and code reference, scheduler and alerts, operations, and known quirks ([maintainer notes](docs/maintainer-notes.md)).

## Included Capabilities

- **Executive Dashboard**: Open CM / PM / Implementation / POC boxes, this year's **Products and Services targets** (showing colored achievement progress `< 50%` red, `50%–99%` orange, `≥ 100%` green above the black target figure) and **Recog / Not Recog** boxes, **Overview** PIC-scoped tables (Implementation Status, POC Status, Preventive Maintenance, and Corrective Maintenance — each user sees only items assigned to them while Super Admin sees all), **Target Product & Services** (each product's target of the year against what is recognized), active incidents, upcoming PM schedules, and alert dispatch stream.
- **Corrective Maintenance**: One record per Service Number (created from it) with tabs **General Info | CM 1 … N** (N = the service's CM amount; with CM Option *Unlimited* a new tab appears for each ticket logged). Each tab is an incident (`Reported` -> `Diagnosing` -> `In Repair` -> `Resolved` -> `Closed`) with severity, SLA countdown, root cause, resolution and activity history; a tab opens once the one before it is resolved or closed.
- **Preventive Maintenance**: One record per Service Number with tabs **General Info | Preventive 1 … N** (N = the PM amount): visits planned evenly over the contract, inspection checklists, completion reports; a visit opens once the one before it is completed.
- **Implementation Status**: Project rollout tracking (`Kickoff` -> `Configuration` -> `UAT / Staging` -> `Go-Live`), completion percentage, milestones, and blocker tracking.
- **POC Status**: Proof-of-concept funnel (`Scoping` -> `Active Trial` -> `Evaluation` -> `Approved`) with success criteria and evaluation scorecards.
- **Pipeline Info**: Deal tracking (`Contacted` -> `Negotiation` -> `Offer Sent` -> `Deal Closed`) with deal values and win probabilities.
- **Customer & Business Partner Info**: Enterprise customer accounts with their **logo** (required when a customer is added; reports such as the CM report take the customer logo from it), a **Contact** tab for managing multiple customer/partner contacts (with primary contact synced for emails and reports), and a **History** tab listing all services purchased by the customer.
- **Service Number List**: Auto-generated read-only contract/circuit registry (`SRV-*`) with PID, customer, partner, product, solution, **License Type and Qty**, contract dates, Recog / Recog Date, and a price breakdown (Installation + PM + CM = Total). Status (Active → Expiring Soon → Expired → Closed) is displayed in the record header next to Service Name; **SLA Tier** and **CM Option** appear only when **Maintenance → Corrective** is checked. Checking Service Types (`Installation`, `Corrective`, `Preventive`) automatically creates their linked records and generates matching bottom tabs (`Implementation`, `Corrective`, `Preventive`) showing the linked records. Expiry alerts and one-click reminder scheduling.
- **Products & Solutions**: Products (name, logo, description, Active / Not Active) with their **targets of the year** (**Recognize – Product** for Products achievement + Recog Service Numbers for Services achievement), and Solutions (with optional parent **Product**, Active / EOL / EOS) with their categories.
- **Event Management & Reporting**: Scheduled reminders (one-time or recurring `Daily`/`Weekly`/`Monthly`) with a background PostgreSQL worker (`src/instrumentation.ts`), live SMTP email alerting (`nodemailer`) + Sandbox Outbox audit log, CSV exports, and email digest dispatch.
- **Team & RBAC**: User management (`Super Admin`, `Service Manager`, `Field Engineer`, `Account Lead`, `Viewer`) with user **profile pictures**, master **Job Titles** (BOD → GM → AGM → Manager → Team Leader → Member), **Department & Groups** synced with Job Title, **Teams** structured by Job Title hierarchy, **Product Assigned**, and a combined **Roles & Scopes** permission matrix.
- **Sessions**: signed out after a period without activity that a Super Admin chooses in **Settings → Session** (15 min to 1 day), with a warning one minute before.

## Prerequisites & Installation

Before running **VirtusMS** on a local machine or server, ensure the following tools are installed:

| Tool | Version | Purpose |
| --- | --- | --- |
| **Git** | `2.x+` | Clone the repository and pull updates |
| **Node.js** | `20+` required (`22 LTS` recommended) | Next.js 15 / React 19 runtime |
| **pnpm** | `10+` (latest recommended) | Package manager (`pnpm-lock.yaml`, `pnpm-workspace.yaml`) |
| **PostgreSQL** or **Docker + Docker Compose** | PostgreSQL `16+` (`postgres:16-alpine` in `docker-compose.yml`) | Database backend |

### Install Commands by OS

#### Ubuntu / Debian (Linux Server / WSL)

1. Install base utilities (`git`, `curl`, CA certificates):
   ```bash
   sudo apt-get update && sudo apt-get install -y git curl ca-certificates
   ```
2. Install **Node.js 22 LTS** via NodeSource:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
   ```
3. Install **pnpm** via the official installer:
   ```bash
   curl -fsSL https://get.pnpm.io/install.sh | sh -
   source ~/.bashrc
   ```
4. Install a database backend (**choose one**):
   - **Choice A — Native PostgreSQL:**
     ```bash
     sudo apt-get install -y postgresql postgresql-client
     sudo systemctl enable --now postgresql
     ```
     *(If running inside WSL without systemd, use `sudo service postgresql start` instead of `systemctl`.)*
   - **Choice B — Docker Engine + Compose plugin:**
     ```bash
     sudo apt-get install -y docker.io docker-compose-plugin
     sudo systemctl enable --now docker
     ```
     *(Optional, to run Docker without `sudo`: `sudo usermod -aG docker "$USER"`, then re-open your shell.)*

#### macOS (Homebrew)

```bash
brew install git node@22 pnpm
```

Then install **one** database backend:

- **Native PostgreSQL:**
  ```bash
  brew install postgresql@16 && brew services start postgresql@16
  ```
- **Docker Desktop:**
  ```bash
  brew install --cask docker
  ```

#### Windows (PowerShell / winget)

```powershell
winget install Git.Git OpenJS.NodeJS.LTS pnpm.pnpm
```

Then install **one** database backend:

- **Native PostgreSQL:**
  ```powershell
  winget install PostgreSQL.PostgreSQL.16
  ```
- **Docker Desktop:**
  ```powershell
  winget install Docker.DockerDesktop
  ```

### Verify Installations

Run these commands to confirm every prerequisite is ready:

```bash
git --version && node -v && pnpm -v
```

And check whichever database backend you installed:

```bash
psql --version          # If using native PostgreSQL
docker compose version  # If using Docker
```

## Setup & Local Development

1. **Clone the repository:**
   ```bash
   git clone https://github.com/irregoolarr/virtusapp.git
   cd virtusapp
   ```

2. **Create `.env.local` from `.env.example`:**
   ```bash
   cp .env.example .env.local
   ```
   > For production or shared servers, update `SESSION_SECRET` and the database password in `.env.local` (and `DATABASE_URL` accordingly).

3. **Start and initialize PostgreSQL (choose one option):**
   - **Option A — Docker Compose** (automatically creates the `virtus` user and `virtusapp` database matching `.env.example`):
     ```bash
     docker compose up -d
     ```
   - **Option B — Native PostgreSQL** (create the `virtus` role and `virtusapp` database):
     ```bash
     sudo -u postgres psql -v ON_ERROR_STOP=1 <<'SQL'
     CREATE ROLE virtus WITH LOGIN PASSWORD 'virtus_dev_pass' CREATEDB;
     CREATE DATABASE virtusapp OWNER virtus;
     \c virtusapp
     GRANT ALL ON SCHEMA public TO virtus;
     SQL
     ```

4. **Install dependencies, create the tables and the first admin:**
   ```bash
   pnpm install
   pnpm db:push
   ADMIN_EMAIL="you@company.com" ADMIN_PASSWORD="at-least-8-chars" ADMIN_NAME="Your Name" pnpm db:seed
   ```
   The database starts **empty**: only the 5 default roles and this one Super Admin are created.
   Add your team in **User Management** after signing in.
   You can also put `ADMIN_*` in `.env.local` and load it with `set -a; . ./.env.local; set +a`.

5. **Run the application:**
   - **Development mode:**
     ```bash
     pnpm dev
     ```
   - **Production server:**
     ```bash
     pnpm build
     pnpm start
     ```
   Open `http://localhost:3000/login` in your browser.

### Updating Your Local Server

When new commits are pushed to GitHub, pull and apply changes locally:

```bash
git pull
pnpm install      # Run if package.json or pnpm-lock.yaml changed
pnpm db:push      # Run if src/db/schema.ts changed
```

Then restart the app (`pnpm dev`, or rebuild and restart with `pnpm build && pnpm start` in production). Your `.env.local` configuration and PostgreSQL data are not tracked in git and will remain untouched across `git pull`.

## Deploying on Your Own Server (Production)

VirtusMS runs as one always-on Node.js process (`next start`) next to PostgreSQL. The process also runs the
background scheduler every 60 seconds (reminder emails, Corrective SLA, Preventive visits, go-live and POC
review checks), so it must stay running — use a service manager such as systemd.

### 1. Install and configure (once)
Follow **Prerequisites & Installation** and **Setup** above, then set at least these in `.env.local`:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Your PostgreSQL database, e.g. `postgresql://virtus:<password>@localhost:5432/virtusapp` |
| `SESSION_SECRET` | Random string, e.g. `openssl rand -hex 32` |
| `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | The first Super Admin created by `pnpm db:setup` |
| `COOKIE_SECURE` | Leave unset behind HTTPS. Set `"false"` only if users reach the app over plain HTTP |
| `SMTP_*` | Optional (SMTP can also be set in the app's **Settings** page) |

`drizzle-kit` and the seed/test scripts don't read `.env.local` by themselves — load it into the shell first,
otherwise they fall back to `localhost:5432` with the default credentials:
```bash
set -a && . ./.env.local && set +a
pnpm install
pnpm db:setup        # = drizzle-kit push + create roles and the first Super Admin
pnpm build
```

To wipe the database and start from zero again (all data is lost — back it up first with `pg_dump`):
```bash
CONFIRM_RESET=yes pnpm db:reset
```

### 2. Run it as a service (starts at boot)
Example systemd **user** service, `~/.config/systemd/user/virtusapp.service` (adjust the path):
```ini
[Unit]
Description=VirtusMS
After=network-online.target

[Service]
WorkingDirectory=/home/<user>/virtusapp
Environment=NODE_ENV=production
# Behind a reverse proxy, listen on localhost only. next start reads .env.local.
ExecStart=/home/<user>/virtusapp/node_modules/.bin/next start --hostname 127.0.0.1 --port 3000
Restart=on-failure

[Install]
WantedBy=default.target
```
```bash
sudo loginctl enable-linger "$USER"          # once: start user services at boot
systemctl --user daemon-reload
systemctl --user enable --now virtusapp
journalctl --user -u virtusapp -f            # logs
curl -s http://127.0.0.1:3000/api/health     # {"ok":true,"database":"postgresql","schedulerActive":true,...}
```

### 3. HTTPS
Put a reverse proxy with a TLS certificate in front of port 3000, for example Caddy:
```
vms.example.com {
    reverse_proxy 127.0.0.1:3000
}
```
With HTTPS in place leave `COOKIE_SECURE` unset, so the session cookie is `Secure`.

### 4. Deploying updates
```bash
cd ~/virtusapp && set -a && . ./.env.local && set +a
git switch main && git pull --ff-only
pnpm install --frozen-lockfile
pg_dump "$DATABASE_URL" -Fc -f ~/virtusapp-backups/virtusapp-$(date +%F-%H%M).dump   # before schema changes
pnpm db:push                                  # only if src/db/schema.ts changed (additive changes apply in place)
pnpm build
systemctl --user restart virtusapp
curl -s http://127.0.0.1:3000/api/health
```

### Dev workflow
```bash
git checkout -b feature/my-change    # develop with pnpm dev (stop the service first, or use a second clone:
                                     # both use port 3000 and the .next folder)
pnpm typecheck && pnpm build && pnpm test
git switch main && git merge --ff-only feature/my-change && git push origin main
# then deploy with step 4
```

## Architecture

One Next.js project, deployed as one app, with a strict frontend / backend split inside it.

```
src/
├── app/                    Frontend pages (all client-side, "use client")
│   └── api/**/route.ts     Backend HTTP layer — thin: auth + validate + call a service
├── components/             UI components (grid, charts, shell) — never touch the database
├── server/                 Backend only
│   ├── http.ts             route() guard, parseBody(), ApiError, serialize()
│   └── services/*.ts       Business logic and database access (one file per module)
├── shared/                 Used by BOTH sides — no server imports
│   ├── constants.ts        Stages, statuses, enums
│   ├── schemas.ts          zod request schemas (API validates with them)
│   └── types.ts            API response types (pages import these)
├── db/                     Drizzle schema, connection, seed
└── lib/                    auth/session, RBAC permission list, mailer, formatting
```

**Rules that keep the split clean**

- Pages and components talk to the backend only through `fetch("/api/...")`. They import from `@/shared/*`, `@/components/*` and `@/lib/utils`/`@/lib/rbac` — never from `@/db`, `@/server` or `@/lib/auth`.
- A route file only does HTTP work. Example:
  ```ts
  export const POST = route("maintenance:write", async ({ req, user }) => {
    const input = await parseBody(req, correctiveCreateSchema, "Invalid corrective maintenance input");
    return created({ item: await createCorrective(input, user.id) });
  });
  ```
  `route()` returns 401/403 before the handler runs; services throw `ApiError` (400/404/409) which becomes `{ "error": "..." }`.
- Services return `Wire<T>` values (dates as ISO strings, exactly what JSON sends), typed against `src/shared/types.ts`. If the database or a service drifts from what the pages expect, `pnpm typecheck` fails.

**Adding a module:** add the table in `src/db/schema.ts` → enums in `shared/constants.ts` → request schema in `shared/schemas.ts` → response type in `shared/types.ts` → `server/services/<module>.ts` → thin `app/api/<module>/route.ts` → page using the shared types.

**Splitting into two projects later:** `src/app` (minus `api`) + `src/components` + `src/shared` become the frontend; `src/server` + `src/db` + `src/lib` + `src/shared` + the route files become the backend. The frontend already only speaks HTTP.

## Currency

All amounts (service prices, deal values, targets) are stored and shown in **Rupiah (IDR)**, as whole rupiah in `bigint` columns. There is no exchange rate.

## Service Numbers workflow

- **Fields:** Service Number, PID (project ID), Customer, Partner (both picked from **Customers & Partners**), Service Name, Service Type, Price Service, Status, SLA Tier, CM Option, Start / End Date, Solution and its Category, **Recog** and **Recog Date**, Product (from **Products & Solutions**) and Assigned PIC.
- **Recog** (revenue recognition) is set by hand: **Not Recog** (default) or **Recog**, which needs the **Recog Date**. Going back to Not Recog clears the date. The list can be filtered on it. A category must belong to the chosen solution; choosing another solution clears the category.
- **Service Type** is Installation and/or Maintenance; Maintenance is Preventive, Corrective or both. At least one is required.
- **CM Option** (next to SLA Tier): **Standard** or **Managed Service** use the **Amount of CM** as the number of corrective tickets; **Unlimited** has no CM amount (the field shows *Unlimited*) and the Corrective record gets a new tab each time a ticket is logged. Switching back from Unlimited needs a CM amount that covers the tickets already used.
- **Price Service** is a breakdown; each part appears only while its type is ticked, and the **Total** is calculated (any total sent by a client is ignored):

  | Part | Input |
  |---|---|
  | Installation | Installation Total Price |
  | Maintenance = PM + CM | **PM Price** + **Amount of PM** (visits) · **CM Price** + **Amount of CM** (tickets) |
  | **Total** | Installation + Maintenance |

  Prices are typed as plain numbers and shown with thousand separators (`15.000.000`); they are text boxes, so there are no up/down arrows and the mouse wheel never changes them. The amounts (1–60) set how many tabs the service's Preventive / Corrective records get. They can't go below what is already in use (a logged ticket, or a visit that is under way or done).
- **What each type does when the service is saved:**

  | Ticked | Result |
  |---|---|
  | **Installation** | A new **Implementation** project (Kickoff, standard milestones) is added, led by the PIC. Its go-live target is the service's Start Date when that is still ahead. |
  | **Preventive** | The service's **Preventive record** (`PMR-…`) is created with its PM-amount visits planned evenly over the (remaining) contract — each in the middle of its period, at 09:00 WIB — for the PIC. Changing the PM amount later adds visits, or moves untouched trailing ones to the Recycle Bin. |
  | **Corrective** | The service's **Corrective record** (`CMR-…`) is created with CM-amount empty tabs. A tab becomes a ticket only when someone logs it, which is when its SLA clock and alerts start. |

  Customer, Partner, Product and PIC come from the service. Only types that were **newly ticked** are assigned, and a menu that already has a record for the service is left alone, so saving again never duplicates. Unticking a type keeps its record and history. Deleting the service moves it with its records, tickets and visits to the Recycle Bin. An expired contract adds nothing. This runs whatever other permissions the person saving the service has.
- **Status is automatic** and cannot be edited: **Active** when the service is created, **Expiring Soon** once 3 months or less are left to the End Date, **Expired** when the End Date is reached, and **Closed** once **Recog** is set. Recog also sets all the service's Corrective / Preventive records to **PO/Closed**; going back to Not Recog undoes both. The list works it out live, and the scheduler also keeps the stored value in step.

## Corrective & Preventive records

Both menus list **one record per Service Number**; there is no New button — records come from Service Numbers. Opening a record shows a **full page** with tabs:

```
General Info | CM 1 | CM 2 | CM 3 | CM 4        (Preventive 1 … N on a Preventive record)
```

- **General Info** shows where the record comes from (information only, nothing to save): its Service Number, PID, customer, partner, product, PIC, Service Type, contract and status, the CM / PM price and amount, and progress. The **Service Number** opens as a full page over the record, where it can be edited and saved; closing it returns to the record. New tickets and visits go to the service's **PIC** by default. On a Corrective record it also lists the **finished tickets** (Resolved / Closed): **CM k** opens that tab, and **Download** gets its CM report PDF.
- **Status and Date** (under Progress): **OnGoing** while the contract runs, **BAST** once the **BAST** button (top right of General Info) is pressed, and **PO/Closed** when the Service Number is set to **Recog**. **Date** is the day the status last changed. BAST can be pressed once, from OnGoing only; the button is then disabled. The Corrective and Preventive lists show the same Status and Date.
- **Tabs unlock in order:** CM *k* can be logged or edited only once CM *k-1* is **Resolved or Closed**; Preventive *k* only once Preventive *k-1* is **Completed**. Locked tabs are greyed out, and the API refuses edits and actions on them too. Reopening a ticket locks the tabs after it again until it is resolved.
- Links (`/corrective/<id>?tab=2`) and the notification bell open the right tab.

## Corrective Maintenance workflow

- **Logging:** fill an open CM tab and press **Log CM k**. The tab is laid out as:

  | | | |
  |---|---|---|
  | Corrective Title | Category | Status |
  | Symptom & Description (spans three rows) | Sub Category | Assigned Engineer |
  | | Priority | Source |
  | | SLA Target | Escalation Partner |

  followed by **Root Cause Analysis** and **Resolution Detail** (filled in from the CM report when the ticket is resolved). customer, service and product come from the record. A pop-up then asks **how many CM tickets this problem uses** (1 up to the tickets still available, shown as *Tickets available: N of Q*, or *Unlimited*) and **why** (required). Confirm logs it. Tickets are deleted from the last one back, so tabs stay in order.
- **One problem, several tickets:** a problem that uses 2 tickets is logged once on CM *k* and also fills CM *k+1*, which shows the same details read-only (*with CM k*). The problem counts as 2 of the CM amount, the CM amount can't go below that, and the tab after the last one it uses opens once it is resolved.
- **Update Ticket** (on the ticket's tab) revises how many tickets the problem uses, e.g. 1 → 3, with a reason (required; recorded in the Activity History). More tickets take the free tabs right after it, within the CM amount; fewer tickets are only possible while no ticket comes after it, so tabs stay in order.
- **Lifecycle:** Reported → Diagnosing → In Repair → **Resolved** → **Close** (after the customer confirms). **Reopen** (reason required) sends a *resolved* ticket back to Diagnosing with a fresh SLA target. Close and Reopen open inline on the tab.
- **Closed is final:** a closed ticket can't be edited, reopened, deleted or have its ticket count updated (Update Ticket, Reopen and Delete disappear, and its fields are read-only). Its CM report can still be viewed and downloaded, not changed. The API refuses these changes too.
- **Resolved → CM report:** the **Resolved** button at the top of a Corrective tab opens the ticket's **CM report** (`/corrective/<record>/report/<ticket>`), the Laporan Corrective Maintenance template from `src/report/cm-report.html`, pre-filled from the ticket (customer, product, ticket number, dates, priority → severity, root cause, timeline), with the **Virtus logo** already in place (`public/images/virtus-logo-full.png`; it is added to any report that has no vendor logo) and the **customer's logo** from Customers & Partners in the customer logo slot (added to any report whose slot is empty). It saves as a draft while you type. Only the values can be typed in: headings and standard paragraphs are fixed template text, and a **What to fill in** list next to the report shows each value to complete (click one to jump to it) and how many are done. **Confirm** checks that every part is filled in (no empty values or `[…]` template hints; the customer signature date and pictures are optional) and marks what is missing in red. Once complete it generates the **PDF** (A4, cover, contents, BAB 1–7, header and *Halaman X dari Y* footer), stores it, downloads it, goes back to the Corrective record, and resolves the ticket with the report's root cause and actions as the resolution detail. It can also email the customer contact with the PDF attached. Confirming again later (e.g. after a correction or a reopen) regenerates the PDF. The **CM Report** button on the tab and the General Info table download it. The PDF is generated by the app itself (no browser or external tool needed); pictures must be PNG or JPEG, which the editor ensures on upload.
- **Category / subcategory and source** (Phone, Email, Portal, WhatsApp, Monitoring Alert, Walk-in) on every ticket; Reports shows incidents by category and the SLA-met rate.
- **SLA:** target defaults from priority (Critical 4h, High 8h, Medium 24h, Low 72h) and can be changed per ticket. The list and the tab show a live countdown (on track / at risk / breached).
  - A Critical ticket open longer than **Critical Escalation (Minutes)** in **Settings** emails all Super Admins and Service Managers once.
  - A ticket past its SLA target emails the owner and managers once.
  - These checks run with the reminder scheduler (local), the cron endpoint, **Run Due Reminders**, and automatically when the Dashboard or Corrective list is opened (at most once a minute).
- Every change and email is recorded in the ticket's **Activity History**.
- Codes (CMR-2026-001 for records, CM-2026-001 for tickets) come from the database sequence, so they are unique and never reused after a delete.

> **Database tooling note:** PostgreSQL 18 needs `drizzle-kit` ≥ 0.31 (older versions try to drop PG18's named NOT NULL constraints on `db:push`).

## Preventive Maintenance workflow

- **Visits** are planned from the Service Number (see above); their date, scope, category and item type (Firewall, UPS, Backup Verification, …), checklist and engineer can be changed once the visit is open. Planned visits are not deleted one by one — change the PM amount instead.
- **Lifecycle:** Scheduled → In Progress → Verification → **Complete** (findings & actions required; warns about unticked checklist steps; optional PM report email to the customer). Completing a visit opens the next one. Completed visits are not reopened — a problem found later is a Corrective ticket; the completion report stays editable.
- **Schedule tracking:** the list and the tab show *Due in …*, *Due today*, *Overdue …*, *Done on time / late*. Only the visit that is up next on each record is active: its engineer gets a reminder 24 hours before, and the engineer plus managers get an overdue alert once the day has passed (each once per date; rescheduling re-arms them). Later visits wait their turn — no reminders, not in the sidebar count or the bell. PM compliance in Reports counts visits that are due.
- Activity History on every visit.

## Implementations & POC workflow

- **Implementations:** project type, phases Kickoff → Configuration → UAT / Staging, milestones (ticking them moves progress), and a **Blocker** field — saving a blocker emails the lead and managers. **Go-Live** finishes the project: handover notes required, progress 100%, milestones closed, optional customer email. Target go-live countdown with a reminder to the lead 7 days before and a one-time alert to lead + managers when it slips.
- **POC:** success criteria, score, review date countdown (reminder 3 days before, alert when the review passes undecided). **Decide** records the outcome: **Success** (→ Approved, optional pipeline deal in Negotiation with the deal value in IDR), **Extend** (new review date, alerts re-armed) or **Drop**; optional customer email.
- Both: Activity History, record opened as a full page. Finished records (live / decided) are not reopened.

## Pipeline workflow

- Deals move **Contacted → Negotiation → Offer Sent → Deal Closed** with a deal value (IDR), win probability, expected close date, customer, partner, product and owner. Closing a deal sets the probability to 100%.
- Reports shows the **Pipeline Revenue Forecast** (and a pipeline section in the CSV); the email digest includes the closed pipeline value.
- A POC decided as **Success** can create its deal directly. Deleted deals go to the Recycle Bin.
- Permissions: `pipeline:read` / `pipeline:write` / `pipeline:delete` (Service Manager and Account Lead read + write, Viewer read).

## Products & Solutions, Targets and Teams

- **Products** (Products & Solutions → Products): Product Name (unique), **Logo** (fixed 600 × 240 frame), Description, Status Active / Not Active. Enter the product first; once saved, its **Targets** tab opens. Deleting a product moves it with its targets and assignments to the Recycle Bin.
- **Solutions:** Optional parent **Product**, Solution name, Description, Status **Active / EOL / EOS**. Once saved, add its **Categories** (renamed or deleted inline; a Service Number keeps its solution when its category is deleted).
- **Targets** (one per product and year): Year, Start – End date (whole calendar year by default), **Target of the year – Products**, **Recognize – Product** (manual product recognition in Rupiah), and **Target of the year – Services**. Products achievement combines **Recognize – Product** plus the **License** prices of the product's Service Numbers marked **Recog** whose Recog Date falls in the period; Services achievement comes from their **Installation** and **Maintenance** (PM + CM) prices. The Targets tab lists every product's targets with progress bars.
- **Job Titles & Teams** (User Management → Job Titles / Teams): Master **Job Titles** (`BOD`, `General Manager`, `Associate General Manager`, `Manager`, `Team Leader`, `Product Manager`, `Presales / Technical Consultant`, `System Engineer`, plus custom titles) define the hierarchy (`BOD → GM → AGM → Manager → Team Leader → Member`). **Teams** assign users to each hierarchy slot and member list. **Department** and **Groups** stay synced with each user's Job Title. Users can also upload a **profile picture** (in User Management or Profile Settings). **Roles & Scopes** are combined in one tab.
- **Dashboard:** the **Recog `<year>`** / **Not Recog** boxes, and the **Target Product & Services** tab: targets of the chosen year with progress, totals for Products and Services. People see the targets of the products assigned to them; with `dashboard:all_targets` (Super Admin, Service Manager) they see every product's, and can filter by user and team.
- Permissions: `products:read` / `products:write` / `products:delete` cover products, solutions and targets; teams and job titles need `users:manage`.

## Sessions & confirmations

- **Session timeout:** a Super Admin chooses in **Settings → Session** how long a browser may stay unused before it is signed out: 15 min, 30 min, 1, 2, 4 or 8 hours, or 1 day (default 1 hour). Clicks, typing and scrolling count as activity — in any tab of the browser, and in the CM report editor; data that refreshes by itself does not. One minute before, a window in the middle of the screen counts down with **Stay signed in** / **Sign out**. After the timeout the user lands on the sign-in page with a note why, and returns to the same page after signing in.
  The server enforces it too: the browser reports activity at most once a minute (`POST /api/auth/activity`), and a session unused for longer than the timeout is refused (`sessions.last_seen_at`). Sessions still end after 7 days at most.
- **Records open as full pages:** opening or creating a record in any list (customers, partners, service numbers, products, solutions, implementations, POC, pipeline, events, users, roles, teams) shows it as a full page beside the sidebar, like the Corrective / Preventive record pages, with a back link to the list (Esc also closes it, asking first if there are unsaved changes).
- **Confirmations** (delete, delete permanently, …) and short prompts (ticket count, Go-Live, Decide, new target, new note) appear in a small window in the middle of the screen, not the browser's own pop-up.
