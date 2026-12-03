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

## Phase 3: prepaid vending

See `docs/VENDING.md`. No vending or payment provider is connected yet.

## Phase 4: balances, alerts, dashboards and reports

Migration `20261203000023_electricity_monitoring_alerts.sql`.

**Three different measurements, never mixed up**

- _Cumulative consumption (kWh)_: the existing meter readings (`meter_readings`).
- _Remaining prepaid balance (kWh)_ and _instantaneous demand (kW)_: `meter_telemetry`. Each value
  records its source: `remote` (only the server can record it), `employee` (read at the meter,
  verified) or `tenant` (submitted from the tenant portal, not verified). People cannot choose the
  source or the verified flag. Values cannot be edited.
- _Estimates_: `meter_usage_estimates`. Average daily use comes from readings over the last 90 days
  when there are at least two. Otherwise it comes from purchases: each purchase's units over the days
  until the next purchase, averaged. The spec's example (100 kWh over 30 days, 40 over 10, 19 over 5)
  gives 3.71 kWh a day, and the database tests check this. Estimated remaining = last balance, minus
  estimated use since then, plus units issued since then. Days left = estimated remaining divided by
  average daily use. Screens always label these as estimates.

**Alerts**: `electricity_alerts`, raised by the daily electricity check (`run_electricity_alerts`,
called by the daily cron before emails go out) or by **Run check now** on the Electricity Dashboard.
Managers set the thresholds in **Alert settings** on the same page (`electricity_alert_settings`);
the check can be switched off there.

| Alert               | When                                                                                              | Who is told             |
| ------------------- | ------------------------------------------------------------------------------------------------- | ----------------------- |
| Low balance         | Estimated days left at or under the warning / urgent / critical thresholds (7 / 3 / 1 by default) | Managers and the tenant |
| Unusual use         | Use over the last 14 days is above X% of the 90 days before (or below 100/X%); 200% by default    | Managers                |
| No purchases        | Occupied prepaid meter with no token for N days (off until N is set)                              | Managers                |
| Token not issued    | Paid purchase the provider could not issue                                                        | Managers and the tenant |
| Waiting on provider | Paid purchase not confirmed for over an hour                                                      | Managers                |
| SGC key expiring    | Active supply group key expired or expiring within the warning period (30 days)                   | Managers                |
| Tariff ending       | Active tariff ending within the warning period                                                    | Managers                |
| Meter offline       | Meter's communication status is offline                                                           | Managers                |

- There is one open alert per subject. A repeat run refreshes it. If it gets worse it escalates
  (and reopens if acknowledged), and people are notified again.
- When the condition ends, the alert clears itself.
- When a manager resolves an alert (a note is required), it is not raised again for 14 days unless
  it gets worse.
- Notifications use the new **Electricity** category: in the app, and by email when a person turns
  that on.
- Unusual use is worded neutrally and is for a person to investigate. It never says theft or
  tampering.

**Follow-up tasks**: from an alert, managers create a task with an electricity category (meter
inspection, fault investigation, reading collection, replacement, communication, key change, tenant
complaint, maintenance) and assign an employee. The task records the meter (`staff_tasks.meter_id`)
and the property. The existing task flow then takes over: the employee is notified, updates progress
and uploads photos, and the manager is notified when it is done.

**Screens**

- _Electricity Dashboard_ (`/electricity/overview`, managers and administrators): meters by
  payment mode, prepaid sales and units, low balances, vending problems, maintenance, expiring keys,
  tariff compliance and meter communication, plus 12-month charts and open alerts with Acknowledge,
  Create task and Resolve.
- _Prepaid electricity report_ (`/reports/vending`): sales, units, token delivery success, refunds,
  sales by property, low balances, meters without purchases, tariff issues and revenue protection,
  with CSV and PDF export. Consumption by property and meter, monthly use and daily averages remain in
  the Electricity consumption report.
- _Electricity Usage_ (tenant portal, `/tenant/consumption`): property and meter details, the
  balance with where it came from (live, delayed, read by staff, or submitted by the tenant), the
  estimated balance and days left, average daily use, latest reading (actual or estimated),
  warnings, recent purchases and support requests. Tenants can submit the units their meter shows.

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
