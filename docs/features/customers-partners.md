# Customers & Partners

**Page:** `/customers` (tabs *Customers* and *Partners*) · **API:** `/api/customers`, `/api/partners` ·
**Permissions:** `customers:read`, `customers:write`, `customers:delete` · **Code:**
`src/server/services/customers.ts`

## Customers

| Field | Tab | Rule |
|---|---|---|
| Code | — | `CUST-###`, from the id (no year). |
| Name | Details | 2–160, **unique** among customers (see *Unique names*). |
| Industry | Details | 2–100. |
| Tier | Details | `Enterprise` (default), `Mid-Market`, `SMB`. |
| Status | Details | `Active` (default), `Onboarding`, `Prospect`, `Inactive`. |
| **Logo** | Details | `logo`: PNG / JPEG data URL normalized to fixed 600 × 240 px. **Required for a new customer**; when editing it can be replaced but not removed. |
| Contacts (`customer_contacts`) | **Contact** | Managed via **Add** + contacts table: **Primary Contact**, **Contact Email**, **Phone**, **Address**, and **Primary** flag. The primary contact automatically syncs to `customers.contact_*` (used for customer emails & CM reports). |
| Service Purchase History | **History** | Read-only table of all Service Numbers purchased by the customer (Service Number, PID, Service Name, Service Type, Product & Solution, License, Price Service, Contract Period, Status, Recog), filled when the user has `services:read`. |

*Account Manager* and *Notes* were removed from Customers.

The window's `LogoUpload` (and the server normalizer `src/server/pdf/logoNormalize.ts`) takes any picture the
browser can open (PNG, JPEG, WebP, SVG, GIF), auto-trims outer transparent / white whitespace margins, and
centers the artwork proportionally into a fixed **600 × 240 px** (2.5 : 1) PNG (JPEG on white if that exceeds
`MAX_LOGO_CHARS`). The Customers list shows every logo inside a uniform fixed box (`80 × 32 px`), and reports
such as the CM report print both customer and vendor/partner logos inside identical `2.0 in × 0.8 in` slots.
The list leaves the logo out and returns `hasLogo`; `GET /api/customers/:id/logo` (`customers:read`) serves
the picture.

Customers have a simple comments thread (on the Details tab) and an Activity History entity type (`customer`). Grid: New, Open, Delete.

**Delete** moves the customer to the Recycle Bin **together with its contacts and Service Numbers** (cascade) and
everything below them (maintenance records, tickets, visits, CM reports). Implementations, POCs and deals
that only reference the customer keep living with the link blanked; restore re-links them.

## Business partners

| Field | Tab | Rule |
|---|---|---|
| Code | — | `PTR-###`. |
| Name | Details | Required, **unique** among partners (see *Unique names*). |
| Partner type | Details | `Vendor / Principal` (default), `System Integrator`, `Reseller`, `Subcontractor`. |
| Tier | Details | `Platinum`, `Gold` (default), `Silver`, `Authorized`. |
| Status | Details | `Active`, `Onboarding`, `Inactive`. |
| Specialization | Details | Required. |
| Contacts (`partner_contacts`) | **Contact** | Managed via **Add** + contacts table: **Primary Contact**, **Contact Email**, **Escalation / TAC Email**, **Phone**, and **Primary** flag. The primary contact automatically syncs to `business_partners.contact_*`. |

*Notes* was removed from Business Partners.

Partners are referenced by Service Numbers, tickets ("Escalation Partner"), implementations, POCs and deals
(all `set null`). Deleting a partner moves it (with its contacts) to the Recycle Bin.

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
