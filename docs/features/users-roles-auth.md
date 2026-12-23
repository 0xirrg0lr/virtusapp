# Users, Roles & Sessions

**Pages:** `/login`, `/team` (User Management: *Members*, *Teams*, *Job Titles*, *Roles & Scopes*, *Groups*),
`/profile`, `/settings` → Session
**Code:** `src/lib/auth.ts`, `src/lib/rbac.ts` (permission catalogue, default roles, `hasPermission`),
`src/lib/sessionPolicy.ts`, `src/server/services/auth.ts`, `users.ts`, `roles.ts`;
UI `src/components/AuthProvider.tsx`, `SessionTimeout.tsx`, `src/app/login/page.tsx`

## Sign-in

`POST /api/auth/login` `{ email, password }` → `signIn()`:
1. Email is trimmed and lower-cased; the user is loaded with its role.
2. Unknown email and wrong password both return **401 "Invalid credentials"** (no email probing).
   A deactivated account returns **403**.
3. Password check: scrypt (`salt:hex(scrypt(pw, salt, 64))`) with `timingSafeEqual`.
4. `createSession()`: 32 random bytes → raw token in the cookie, `HMAC-SHA256(token, SESSION_SECRET)` stored
   in `sessions.token_hash`; `expires_at` = now + 7 days; `users.last_login_at` updated.
5. Cookie `virtus_session`: `httpOnly`, `sameSite=lax`, `path=/`, expires with the session, `Secure` per
   `sessionCookieSecure()` (on in production unless `COOKIE_SECURE=false`).

The login page sends the user to `?next=<path>` after sign-in when it is a safe same-site path (starts with a
single `/`, not `/login`), else to `/`. It shows a one-time notice explaining why the user was signed out
(`sessionStorage["virtusms:signed-out-notice"]`).

`POST /api/auth/logout` deletes the session row and clears the cookie. `GET /api/auth/me` returns
`{ user, session: { idleTimeoutMinutes } }` or 401.

## Session validity

A request is authenticated (`getUserFromRawToken()`) only if a session row matches the cookie's HMAC and:
- `expires_at > now` (7-day hard limit), **and**
- `last_seen_at > now − idleTimeout − 2 min` (idle limit + grace), **and**
- the user is active.

The user's permissions come from their role on **every request**, so role changes apply immediately.

### Idle timeout

Chosen by a Super Admin in **Settings → Session**: 15, 30, 60 (default), 120, 240, 480 or 1440 minutes
(`app_settings.session_policy`, cached 30 s per process by `getSessionTimeoutMinutes()`).

Client side (`SessionTimeout.tsx`):
- Activity = pointer, key, wheel, scroll and touch events (and `cm:activity` messages from the CM report
  iframe). Data that refreshes by itself does **not** count.
- The last activity time is shared across tabs via `localStorage["virtusms:last-activity"]`, so working in
  one tab keeps all tabs signed in.
- At most once a minute while active, the browser calls `POST /api/auth/activity` (keep-alive →
  `touchSession()` updates `last_seen_at`; 401 if already expired).
- One minute before the timeout a centered dialog counts down with **Stay signed in** / **Sign out**.
- On timeout: `expireSession(notice)` logs out and the user lands on `/login?next=<page>` with the notice.

Server side, a session idle longer than the timeout (+2 min grace) is refused regardless of the browser.

### 401 handling
`AuthProvider` wraps `window.fetch`: any 401 from a same-origin `/api/*` call (except `/api/auth/login` and
`/api/auth/me`) while signed in shows "Your session has expired" once, drops the user and redirects to login.

## RBAC

Permissions are strings stored on the role (`roles.permissions`). The catalogue is `PERMISSIONS` in
`src/lib/rbac.ts` (safe to import from the browser; it has no server imports):

| Module | Keys |
|---|---|
| Dashboard | `dashboard:read`, `dashboard:all_targets` |
| Maintenance | `maintenance:read`, `maintenance:write`, `maintenance:delete` |
| Delivery & POC | `delivery:read`, `delivery:write`, `delivery:delete` |
| CRM & Partners | `customers:read`, `customers:write`, `customers:delete` |
| Service Numbers | `services:read`, `services:write`, `services:delete` |
| Products | `products:read`, `products:write`, `products:delete` (also solutions and targets) |
| Pipeline | `pipeline:read`, `pipeline:write`, `pipeline:delete` |
| Events & Alerts | `events:read`, `events:write`, `events:dispatch`, `events:delete` |
| Reporting | `reports:read`, `reports:export` |
| User Management | `users:read`, `users:manage` (also teams), `rbac:manage` |
| Settings | `settings:manage` |

### Default roles (`DEFAULT_ROLE_DEFINITIONS`, seeded by `pnpm db:seed`)

| Permission | Super Admin | Service Manager | Field Engineer | Account Lead | Viewer |
|---|:-:|:-:|:-:|:-:|:-:|
| dashboard:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| dashboard:all_targets | ✓ | ✓ | | | |
| maintenance:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| maintenance:write | ✓ | ✓ | ✓ | | |
| maintenance:delete | ✓ | ✓ | | | |
| delivery:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| delivery:write | ✓ | ✓ | ✓ | ✓ | |
| delivery:delete | ✓ | | | | |
| customers:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| customers:write | ✓ | ✓ | | ✓ | |
| customers:delete | ✓ | | | | |
| services:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| services:write | ✓ | ✓ | | ✓ | |
| services:delete | ✓ | | | | |
| products:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| products:write | ✓ | ✓ | | | |
| products:delete | ✓ | | | | |
| pipeline:read | ✓ | ✓ | | ✓ | ✓ |
| pipeline:write | ✓ | ✓ | | ✓ | |
| pipeline:delete | ✓ | | | | |
| events:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| events:write | ✓ | ✓ | ✓ | ✓ | |
| events:dispatch | ✓ | ✓ | | | |
| events:delete | ✓ | | | | |
| reports:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| reports:export | ✓ | ✓ | | ✓ | |
| users:read | ✓ | ✓ | ✓ | ✓ | ✓ |
| users:manage | ✓ | ✓ | | | |
| rbac:manage | ✓ | | | | |
| settings:manage | ✓ | | | | |

These are the **seed defaults**. Seeding never overwrites an existing role, so a live database reflects
whatever was changed in the *Scopes* matrix since.

"Managers" in alert emails means **active users whose role slug is `super_admin` or `service_manager`**
(`managerEmails()`), independent of permissions.

### Where permissions are enforced
- **API**: `route("<key>", …)` or `requirePermission()` — the real enforcement. See the
  [API reference](../api-reference.md).
- **UI**: `useAuth().can(key)` hides menu items and buttons (`AppShell` sidebar, grid actions). Cosmetic only.
- Activity History uses the record's module permission (`ENTITY_PERMISSIONS` in `src/server/entities.ts`).
- Recycle Bin uses the module's **delete** permission for list, restore and purge.

### Roles & Scopes management (`/team` → Roles & Scopes)
Combined into one tab (role summary strip with create/delete right above the interactive permission matrix):
- `GET /api/roles` (`users:read`) → roles with `memberCount` + the permission catalogue.
- `POST /api/roles` (`rbac:manage`): custom role; slug = name in snake_case + last 4 digits of a timestamp.
- `PATCH /api/roles/:id` (`rbac:manage`): system role names can't change; **Super Admin always keeps
  `rbac:manage`, `users:manage`, `settings:manage`** (`SUPER_ADMIN_FLOOR`) so admins can't lock themselves out.
- `DELETE /api/roles/:id`: system roles can't be deleted; a role with members returns 409.
- Clickable permission matrix (role × permission), editable inline with `rbac:manage`.

## Job Titles, Teams & User Management (`/team`)

- **Job Titles** (`/team` → *Job Titles*, `/api/job-titles`): Master list with hierarchy tier (`BOD` → `GM` → `AGM` → `Manager` → `Leader` → `Member`), pre-seeded with `BOD`, `General Manager`, `Associate General Manager`, `Manager`, `Team Leader`, `Product Manager`, `Presales / Technical Consultant`, and `System Engineer`. Renaming a title updates users holding it.
- **Teams** (`/team` → *Teams*, `/api/teams`): Teams assign users to Job Title hierarchy slots (`BOD → GM → AGM → Manager → Team Leader`) plus `Members` (`users.team_id`).
- **Members** (`/team` → *Members*, `/api/users`):
  - `GET /api/users` (`users:read`) → members with role, team, `productIds`, `hasAvatar`, last login (never the hash or raw avatar).
  - `POST /api/users` / `PATCH /api/users/:id` (`users:manage`): name, email (unique, lower-cased, 409), password ≥ 6, **Job Title** (chosen from `job_titles`; automatically syncs `department`), optional **Profile Picture** (`avatar`, served via `GET /api/users/:id/avatar`), phone, availability, active, role, team, Product Assigned.
  - `DELETE /api/users/:id`: not yourself; not the **last active Super Admin** (409). Hard delete.
  - Deactivating (`isActive: false`) blocks sign-in and invalidates existing sessions immediately.
- **Groups** (`/team` → *Groups*): Synced with **Job Title** (groups members by Job Title / Department in hierarchy order).

## Profile (`/profile`, any signed-in user)

- `PATCH /api/profile` `{ firstName?, lastName?, avatar? }` → updates name and/or profile picture (`avatar: null` removes it).
- `POST /api/profile/password` `{ currentPassword, newPassword ≥ 8 }`: current must match and differ from
  the new one; **all other sessions of the user are signed out**, the current one stays.

Note the length rules differ: admin-set passwords ≥ 6, self-service ≥ 8, seed admin ≥ 8, login schema ≥ 4.

## Related tests

API suite: *"Health & authentication boundary checks"*, *"RBAC enforcement across Viewer, Field Engineer, and
Super Admin"*, *"Session: idle timeout set in Settings, keep-alive, expired sessions refused"*.
