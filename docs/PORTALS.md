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

### Tenant accounts

Tenants get an account in one of two ways:

- **They sign up themselves** at `/tenant/sign-up` (the **Create Account** button on the tenant
  sign-in page). They give their name, email and, optionally, a phone number. The server
  (`POST /api/tenant/sign-up`) creates an unconfirmed login and emails a confirmation link through
  the business's email account (Settings → Integrations, or the built-in sender). With neither set
  up, Supabase Auth emails a sign-in link through the SMTP server configured in Supabase
  (Authentication → SMTP Settings; `/welcome` must be in its allowed redirect URLs). Following the
  link confirms the address, creates a client profile and opens the Welcome page, where they choose
  a password. The managers are notified.
- **An administrator invites them** from the customer's record.

**Managing tenants**: Quick Add → **Manage tenants** opens `/tenants` (managers and administrators).
It lists every tenant (a customer who lives or lived at a meter, has a portal login or has been
invited) with their current home and meter, when they moved in and where their portal account
stands, with a search and filters. Each name opens the customer record, where tenants are invited
and linked; moving in and out is on the meter's page (Tenant occupancy). The list comes from
`list_tenants` (migration `20261203000025_tenant_list.sql`).

A signed-up account is **not linked to any customer** until an administrator links it from the
customer's record (the customer's email must match the one the tenant signed up with). Until then
the tenant sees a "waiting to be linked" message and nothing of the business: Row Level Security
shows clients only their own customer's records (`supabase/tests/tenant_signup.test.sql`).

Rules (migration `20261203000024_tenant_self_signup.sql`):

- Only the business with `businesses.allow_tenant_signup` switched on accepts sign-ups (at most
  one; switched on automatically for an installation with a single business). With none, the
  page says sign-ups are closed.
- Nothing is taken from editable login details: the business, name and phone come from
  `tenant_signups`, which only the server writes.
- An address that already belongs to someone in Umbane, or has a staff or tenant invitation
  waiting, cannot sign up. The page gives the same answer either way, so nobody can find out who
  has an account. Signing up again before confirming sends a fresh link.
- Sign-ups are rate limited per address and per email. Unconfirmed sign-ups are removed with their
  login after a week by the daily job.
- Supabase's "Allow new users to sign up" stays **off**: sign-ups go through the server, never
  straight to Supabase Auth.
