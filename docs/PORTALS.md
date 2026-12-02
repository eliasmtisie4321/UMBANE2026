# Portals

Umbane has three portals. Each has its own address, sign-in page, dashboard and menu. The four
existing roles decide which portal a person uses; no new role was added.

| Portal               | Roles                  | Sign in           | Lands on              |
| -------------------- | ---------------------- | ----------------- | --------------------- |
| Administrator Portal | administrator, manager | `/login`          | `/` (Overview)        |
| Employee Portal      | staff                  | `/employee/login` | `/employee/dashboard` |
| Tenant Portal        | client                 | `/tenant/login`   | `/tenant/dashboard`   |

## How it works

- `src/auth/portals.ts` decides the portal for each role and maps every portal address onto the CRM
  page that does the work (`PORTAL_PAGES`). `src/App.tsx` registers the CRM's pages again under each
  portal's addresses, so a screen is written once and every portal uses it.
- `ProtectedShell` (administrator portal) sends staff and clients to the same page in their own
  portal, or to that portal's "no access" page when it has no such page.
- `PortalShell` (employee and tenant portals) sends anyone whose role belongs elsewhere to their own
  portal, signed-out visitors to the portal's own sign-in page, and shows "no access" for pages the
  role may not open (`canAccess`).
- Signing in at any of the three pages lands the person in the portal their role belongs to.

These checks only decide which pages and links are shown. **Row Level Security in the database is
the real enforcement**: staff see only the tasks assigned to them, and clients only their own
records, whichever address they type (see `docs/PERMISSIONS.md`).

## Employee Portal

Dashboard, My Tasks, Meters, Submit Reading, Maintenance, Customers, Complaints, Calendar,
Notifications and Profile. Staff also keep the areas they used before the portals existed (Leads,
Sales & Orders, Invoices, Inventory, Communications) at `/employee/...` addresses.

## Tenant Portal

Home, My Property, Electricity, Purchases, Invoices, Report a Problem, Notifications and Profile.
**Buy Electricity** and **My Tokens** are listed but say "Not available yet": they open in a later
phase, once Umbane is connected to a certified vending provider and a payment provider.
