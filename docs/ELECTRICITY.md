# Electricity management

Built in phases (see the implementation prompt). This page covers what exists so far.

## Phase 2: supply groups, tariffs and occupancy

Migration `20261203000021_supply_groups_tariffs_occupancies.sql`.

| Table / view                       | What it holds                                                                                                                                                             | Who can change it                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `supply_groups`                    | Six-digit SGC, utility, ownership (own, client, council), STS edition, key revision, tariff index, key expiry, authorisation reference and document, default flag, status | Managers and administrators                              |
| `tariffs`, `tariff_blocks`         | Charged and approved rates (flat or inclining block), fixed charge, VAT treatment, effective dates, approval reference and document                                       | Managers and administrators                              |
| `tariff_compliance` (view)         | Expired, expiring within 30 days, approval missing, charged above approved, approved rates not recorded                                                                   | Worked out from the data                                 |
| `electricity_meters` (new columns) | Payment mode, STS meter number, supply group, tariff, key revision, tariff index, communication status, last remote reading                                               | Managers and administrators (staff keep everyday fields) |
| `meter_occupancies`                | Which tenant (a customer) occupies a meter, from move-in to move-out                                                                                                      | Managers and administrators                              |

Rules the database enforces (tested in `supabase/tests/electricity.test.sql`):

- An SGC is six digits and is registered once per business. A supply group can only be **activated**
  with an authorisation reference and document, and only an active one can be the default.
- Umbane stores **no STS key material** and generates no tokens.
- A tariff's VAT treatment has **no default**: it must be stated. An active inclining-block tariff
  must have rising blocks ending with one open-ended block (`save_tariff` saves a tariff and its
  blocks in one transaction).
- A meter can only join an **active** supply group and an active tariff that belongs to that supply
  group (or to none).
- Two occupancies of one meter cannot overlap, and an occupancy must be at the meter's own property.
- **Tenants** see only the meters and properties they occupy, and only readings dated within their
  own occupancy: a new tenant never sees the previous tenant's history. Moving out keeps the record.
  Tenants never see supply groups or tariffs.
- Authorisation and approval documents are in the private `electricity-documents` bucket under
  `<business id>/<supply-groups|tariffs>/`, readable only by that business's managers and
  administrators.
- Changes to supply groups, tariffs and occupancies are written to the audit log.

Screens: **Supply Groups** (`/electricity/supply-groups`), **Tariffs** (`/electricity/tariffs`), and on
each meter's page the **Supply and STS** and **Tenant occupancy** panels (staff can view them;
tenants never see them).

## Migration history (reconciled 2 December 2026)

The live database records migrations by the time they were applied, not by file name, so the two
lists do not line up one to one. Checked object by object:

| Repository file                                                                                                  | Live database                                                                           |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `…000001`–`…000017`, `…000003` (tenant linking), `…000018` (search and calendar), `…000020` (tenant invitations) | Applied (`…000018` appears as version `20261127163738`: this is the "0018 discrepancy") |
| `20261202000002_notification_realtime`                                                                           | **Was missing**; applied 2 December 2026                                                |
| `20261203000019_access_request_approval`                                                                         | **Was missing**; applied 2 December 2026                                                |
| `20261202000001_prepaid_utility_vending`                                                                         | Never applied; **removed** (superseded by `…000021`)                                    |
| `20261203000021_supply_groups_tariffs_occupancies`                                                               | Not yet applied: apply after this PR is merged                                          |

`npm run verify:prod` checks every migration against the live database; keep its list in step with
`supabase/migrations` (`src/securityConfig.test.ts` enforces this). Never replay old migrations on
production; apply only the ones the check reports missing.
