# Customers & Partners

**Page:** `/customers` (tabs *Customers* and *Partners*) · **API:** `/api/customers`, `/api/partners` ·
**Permissions:** `customers:read`, `customers:write`, `customers:delete` · **Code:**
`src/server/services/customers.ts`

## Customers

| Field | Rule |
|---|---|
| Code | `CUST-###`, from the id (no year). |
| Name | 2–160. |
| Industry | 2–100. |
| Tier | `Enterprise` (default), `Mid-Market`, `SMB`. |
| Status | `Active` (default), `Onboarding`, `Prospect`, `Inactive`. |
| Contact name / **email** / phone | Email is required and is **the address customer notifications go to** (Resolve, PM report, Go-Live, POC decision, CM report). |
| Address, Notes | |
| Account manager | `manager_id`, defaults to the creator. |
| **Logo** | `logo`: a PNG / JPEG data URL (≤ `MAX_LOGO_CHARS`, must decode with `decodeImage()`). **Required for a new customer**; when editing it can be replaced but not removed. Customers added before logos existed have none (the grid shows *Missing*). |

The window's `LogoUpload` shrinks any picture the browser can open (PNG, JPEG, WebP, SVG, GIF) to at most
800 × 320 px and stores it as PNG (JPEG on white if that is still too large). Reports take the customer
logo from here: the CM report's customer logo slot is filled automatically (see Corrective Maintenance).
The list leaves the logo out and returns `hasLogo`; `GET /api/customers/:id/logo` (`customers:read`) serves
the picture.

The list adds `serviceCount` and `commentCount`. Customers have a simple comments thread and an Activity
History entity type (`customer`). Grid: New, Open, Delete, *My Accounts* (manager = me).

**Delete** moves the customer to the Recycle Bin **together with its Service Numbers** (cascade) and
everything below them (maintenance records, tickets, visits, CM reports). Implementations, POCs and deals
that only reference the customer keep living with the link blanked; restore re-links them.

## Business partners

| Field | Rule |
|---|---|
| Code | `PTR-###`. |
| Name, Specialization | Required. |
| Partner type | `Vendor / Principal` (default), `System Integrator`, `Reseller`, `Subcontractor`. |
| Tier | `Platinum`, `Gold` (default), `Silver`, `Authorized`. |
| Contact name / email / phone | Required name + email. |
| Escalation email | Optional (empty string stored as null). |
| Status | `Active`, `Onboarding`, `Inactive`. |
| Address, Notes | |

Partners are referenced by Service Numbers, tickets ("Escalation Partner"), implementations, POCs and deals
(all `set null`). Deleting a partner goes to the Recycle Bin.

## Notes

- `updateCustomer` / `updatePartner` write the partial body directly (`set({...d})`), validated by
  `customerCreateSchema.partial()` / `partnerCreateSchema.partial()`.
- A Service Number linked to an Implementation must belong to the implementation's customer
  (`checkServiceBelongsToCustomer`).
