# Products, Solutions, Targets & Teams

The flowchart these features came from is kept in
[`logic/system_flow_data_structure_documentation.md`](../../logic/system_flow_data_structure_documentation.md):
Service Number → Recog / Not Recog → Dashboard and Products & Solution → Target Products ↔ User
(Roles, Product Assigned, Team) → Dashboard *Target Product & Services*.

```mermaid
flowchart LR
  SN[Service Number<br/>product, prices] -->|Recog + Recog Date| ACH[Achievement]
  T[Product target<br/>year, period, Products IDR, Services IDR] --> ACH
  ACH --> D[Dashboard: Target Product & Services]
  U[User] -->|Product Assigned| UP[user_products]
  UP --> D
  U -->|Team| TM[Team]
  TM -->|filter| D
```

## Products

**Page:** `/products` → *Products* tab · **API:** `/api/products` · **Permissions:** `products:read`,
`products:write`, `products:delete` · **Code:** `src/server/services/products.ts`

| Field | Rule |
|---|---|
| SKU / License | 2–48 chars, stored **upper-case**, unique (409 "SKU / License … already exists"). |
| Product Name | 2–160 chars. |
| Description | ≤ 5000 chars. |
| Status | `Active` / `Not Active`. |

The list adds `serviceCount` (Service Numbers using it), `targetCount` and `assignedUsers`. In the UI the
product is saved first; its **Targets** tab opens once it exists. Deleting a product moves it **with its
targets and user assignments** to the Recycle Bin; Service Numbers, tickets etc. that pointed at it lose the
link and get it back on restore.

The old product fields *vendor/principal, linked partner, SLA target, unit price* were removed on purpose
(see the flowchart notes).

## Solutions & categories

**Page:** `/products` → *Solutions* tab · **API:** `/api/solutions`, `/api/solutions/:id/categories[/:categoryId]`
· **Permissions:** `products:*` · **Code:** `src/server/services/solutions.ts`

- Solution: name (unique), description, status `Active`, `EOL` (End of Life), `EOS` (End of Support).
- Categories are added **after** the solution is saved; renamed or deleted inline. Names are unique within a
  solution (409).
- A Service Number can reference a solution and one of its categories; the category must belong to the
  solution. Deleting a category leaves the Service Number with its solution and no category. Deleting a
  solution (Recycle Bin) takes its categories.

## Targets

**Page:** `/products` → *Targets* tab, and per product · **API:** `/api/product-targets` · **Permissions:**
read `products:read`, create/edit/delete `products:write` · **Code:** `src/server/services/productTargets.ts`,
UI `src/components/products/targets.tsx`

| Field | Rule |
|---|---|
| Product | Must exist. |
| Year | 2000–2100; **one target per product per year** (409). |
| Start – End date | End ≥ Start. The UI defaults to the whole calendar year. |
| Target of the year – Products | Rupiah. |
| Target of the year – Services | Rupiah. |

### Achievement (`listTargets()`)

For each target, take the product's Service Numbers with `recog_status = 'Recog'` whose **Recog Date**
(compared as `YYYY-MM-DD`) falls within `[start_date, end_date]`, and sum `servicePrice()` of each:

- **Achieved Products** = Σ License price (`license_price_idr`, the product itself)
- **Achieved Services** = Σ Installation + Maintenance price (PM + CM)

(Until December 2026 Installation counted toward Products; it now counts toward Services, and Products is
reached by the License price entered on the Service Number.)

Each target also returns `recogServiceCount` and `userIds` (users who have that product assigned).
`percentOf(achieved, target)` → whole percent (0 when there is no target). Target deletes are hard deletes
(not via the Recycle Bin).

## Teams & Product Assigned

**Page:** `/team` (User Management) → *Teams* tab, and *Members* → open a user · **API:** `/api/teams`,
`/api/users` · **Permissions:** `users:read` to view, **`users:manage`** to change · **Code:**
`src/server/services/teams.ts`, `users.ts`

- Team: name (unique, 2–100), description. The list includes members. Deleting a team leaves its members
  without a team (`team_id` set null). Hard delete.
- Each user has **one team** (`users.team_id`) and a **Product Assigned** list (`user_products`). Saving a
  user with `productIds` *replaces* the list (all products must exist).

## Dashboard: Target Product & Services

`GET /api/dashboard` → `targets: { all, items }`:
- With **`dashboard:all_targets`** (Super Admin, Service Manager by default): every product's targets;
  the panel can filter by **user** (their assigned products) and **team** (products assigned to any member).
- Without it: only targets of products assigned to the current user (empty when none are assigned).

`TargetsPanel` picks the current year if it has targets, else the latest year, and shows each product's
progress plus totals for Products and Services.

## Related tests

API test *"Products & Solutions, Targets, Teams, Recog: achievement and who sees which targets"*.
