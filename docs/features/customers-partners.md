# Customers & Partners

**Page:** `/customers` (tabs *Customers* and *Partners*) · **API:** `/api/customers`, `/api/partners` ·
**Permissions:** `customers:read`, `customers:write`, `customers:delete` · **Code:**
`src/server/services/customers.ts`

## Customers

| Field | Rule |
|---|---|
| Code | `CUST-###`, from the id (no year). |
| Name | 2–160, **unique** among customers (see *Unique names*). |
| Industry | 2–100. |
| Tier | `Enterprise` (default), `Mid-Market`, `SMB`. |
| Status | `Active` (default), `Onboarding`, `Prospect`, `Inactive`. |
| Contact name / **email** / phone | Email is required and is **the address customer notifications go to** (Resolve, PM report, Go-Live, POC decision, CM report). |
| Address, Notes | |
| Account manager | `manager_id`, defaults to the creator. |
| **Logo** | `logo`: a PNG / JPEG data URL (≤ `MAX_LOGO_CHARS`, must decode with `decodeImage()`). **Required for a new customer**; when editing it can be replaced but not removed. Customers added before logos existed have none (the grid shows *Missing*). |

The window's `LogoUpload` (and the server normalizer `src/server/pdf/logoNormalize.ts`) takes any picture the
browser can open (PNG, JPEG, WebP, SVG, GIF), auto-trims outer transparent / white whitespace margins, and
centers the artwork proportionally into a fixed **600 × 240 px** (2.5 : 1) PNG (JPEG on white if that exceeds
`MAX_LOGO_CHARS`). The Customers list shows every logo inside a uniform fixed box (`80 × 32 px`), and reports
such as the CM report print both customer and vendor/partner logos inside identical `2.0 in × 0.8 in` slots.
The list leaves the logo out and returns `hasLogo`; `GET /api/customers/:id/logo` (`customers:read`) serves
the picture.

The list adds `serviceCount`, `commentCount` and `licenses`: the customer's products and licenses, one row
per Service Number (`CustomerLicense`: service number / name / status, product name / SKU, solution ·
category, License Type, License Qty), newest first. `licenses` is only filled for people with
`services:read` (empty otherwise). The page shows it as a *Products* column, a *Products & Licenses* line in
the row details (Qty summed per product and type, e.g. "FortiGate 100F (30 × Subscription)") and a
read-only *Products & Licenses* table in the customer window whose service numbers open the service.
Licenses are entered on the Service Number (see [Service Numbers](service-numbers.md#price-breakdown)).

Customers have a simple comments thread and an Activity History entity type (`customer`). Grid: New, Open,
Delete, *My Accounts* (manager = me).

**Delete** moves the customer to the Recycle Bin **together with its Service Numbers** (cascade) and
everything below them (maintenance records, tickets, visits, CM reports). Implementations, POCs and deals
that only reference the customer keep living with the link blanked; restore re-links them.

## Business partners

| Field | Rule |
|---|---|
| Code | `PTR-###`. |
| Name | Required, **unique** among partners (see *Unique names*). |
| Specialization | Required. |
| Partner type | `Vendor / Principal` (default), `System Integrator`, `Reseller`, `Subcontractor`. |
| Tier | `Platinum`, `Gold` (default), `Silver`, `Authorized`. |
| Contact name / email / phone | Required name + email. |
| Escalation email | Optional (empty string stored as null). |
| Status | `Active`, `Onboarding`, `Inactive`. |
| Address, Notes | |

Partners are referenced by Service Numbers, tickets ("Escalation Partner"), implementations, POCs and deals
(all `set null`). Deleting a partner goes to the Recycle Bin.

## Unique names

`src/server/services/companyNames.ts`. A name is stored tidy (trimmed, runs of spaces collapsed) and must
not match another customer's (for customers) or another partner's (for partners), ignoring case and extra
spaces: "PT Maju  Jaya" = "pt maju jaya". The same company may be both a customer and a partner.
- Create / rename onto a taken name → **409** "A customer named “…” already exists (CUST-004)" (or "A
  business partner named …").
- The form warns under the name as it is typed and keeps Save disabled while it clashes.
- Recycle Bin restore of a customer / partner whose name was taken since is refused (409, "Rename one of
  them first").
- Checked in the service before saving (no database constraint), so two saves at the very same moment could
  still both pass.

## Notes

- `updateCustomer` / `updatePartner` write the partial body (`set({...d})`, with the tidied name), validated
  by `customerCreateSchema.partial()` / `partnerCreateSchema.partial()`.
- A Service Number linked to an Implementation must belong to the implementation's customer
  (`checkServiceBelongsToCustomer`).
