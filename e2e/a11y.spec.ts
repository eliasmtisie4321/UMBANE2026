import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { mockBackend, type Role } from './support/backend'

/**
 * Automated accessibility checks (axe-core, WCAG 2.1 A and AA): labels, names, contrast, landmarks
 * and ARIA use. Runs on desktop, tablet and phone. Keyboard use and screen readers still need the
 * manual checks in docs/QA.md.
 */
const PAGES: Array<[string, Role | undefined, string]> = [
  ['/login', undefined, 'Sign In'],
  ['/create-account', undefined, 'Create'],
  ['/tenant/sign-up', undefined, 'Create your tenant account'],
  ['/', 'manager', 'Welcome'],
  ['/customers', 'manager', 'Customers'],
  ['/customers/new', 'staff', 'customer'],
  ['/support-tickets/new', 'client', 'Report a Problem'],
  ['/invoices', 'manager', 'Invoices'],
  ['/reports', 'manager', 'Reports'],
  ['/automations', 'manager', 'Automations'],
  ['/notifications/settings', 'staff', 'Notification settings'],
  ['/settings', 'administrator', 'Settings'],
  ['/settings/audit', 'administrator', 'Audit log'],
  ['/settings/integrations', 'administrator', 'Integrations'],
  ['/marketing', 'manager', 'Marketing'],
  ['/calendar', 'staff', 'Calendar'],
  ['/account/security', 'client', 'password'],
  ['/electricity/supply-groups', 'manager', 'Supply Groups'],
  ['/electricity/tariffs', 'manager', 'Tariffs'],
  ['/electricity/tariffs/new', 'manager', 'Add Tariff'],
  ['/employee/dashboard', 'staff', 'Welcome'],
  ['/tenant/buy-electricity', 'client', 'Not available yet'],
  ['/tenant/tokens', 'client', 'My Tokens'],
  ['/electricity/purchases', 'manager', 'Prepaid Transactions'],
  ['/electricity/overview', 'manager', 'Open alerts'],
  ['/tenant/consumption', 'client', 'Meter 01234567890'],
  ['/reports/vending', 'manager', 'Revenue protection'],
  ['/tenants', 'manager', 'Tenants'],
]

// Data for the electricity dashboards, so their tables, alerts and forms are checked too.
const months = Array.from({ length: 12 }, (_, i) => ({
  month: `2026-${String(i + 1).padStart(2, '0')}-01`,
  sales: 100 * i,
  units: 30 * i,
  kwh: 250,
  failed: i % 4 === 0 ? 1 : 0,
}))
const alert = {
  id: 'al1',
  kind: 'unusual_usage',
  severity: 'warning',
  status: 'open',
  title: 'Unusual electricity use on meter MTR-0002',
  detail: 'Recent use is 3.1× the usual daily amount. Worth checking.',
  meter_id: 'e2',
  property_name: 'Karoo Office',
  customer_name: 'Thabo Mokoena',
  task_id: null,
  task_status: null,
  task_reference: null,
  first_seen_at: '2026-12-01T06:00:00Z',
  last_seen_at: '2026-12-03T06:00:00Z',
}
const RPC = {
  electricity_overview: {
    meters: 12,
    prepaid_active: 8,
    credit_active: 3,
    mode_not_set: 1,
    sales_month: 557,
    units_month: 169,
    sales_12_months: 5500,
    units_12_months: 1690,
    low_balance: 2,
    balances_known: 5,
    failed_vends: 1,
    pending_vends: 0,
    pending_maintenance: 4,
    expiring_keys: 1,
    tariffs_active: 3,
    tariff_issues: 1,
    communication: { online: 2, offline: 1, unknown: 6, not_applicable: 3 },
    alerts_open: 1,
    months,
    by_property: [{ name: 'Sunrise Apartments', sales: 557, units: 169 }],
    alerts: [alert],
    settings: {
      enabled: true,
      warning_days: 7,
      urgent_days: 3,
      critical_days: 1,
      unusual_percent: 200,
      no_purchase_days: 0,
      expiry_days: 30,
      last_run_at: null,
      last_result: null,
    },
  },
  tenant_electricity_overview: {
    settings: { warning_days: 7, urgent_days: 3, critical_days: 1 },
    meters: [
      {
        meter_id: 'e1',
        serial_number: 'MTR-0001',
        sts_meter_number: '01234567890',
        payment_mode: 'prepaid',
        status: 'active',
        communication_status: 'unknown',
        property_name: 'Sunrise Apartments',
        property_address: '12 Long Street',
        property_city: 'Cape Town',
        is_current: true,
        latest_reading_date: '2026-10-01',
        latest_reading_kwh: 1385.25,
        latest_reading_is_estimate: false,
        latest_reading_method: 'manual',
        balance_kwh: 10,
        balance_recorded_at: '2026-12-03T07:00:00Z',
        balance_source: 'tenant',
        balance_verified: false,
        avg_daily_kwh: 3.711,
        avg_method: 'purchases',
        est_remaining_kwh: 10,
        est_days_remaining: 2.7,
        last_purchase_at: '2026-12-03T05:00:00Z',
        last_purchase_kwh: 10,
      },
    ],
    purchases: [],
    alerts: [
      {
        id: 'a1',
        kind: 'low_balance',
        severity: 'urgent',
        title: 'Low electricity balance',
        detail: 'About 10 kWh left (estimate).',
        first_seen_at: '2026-12-03T06:00:00Z',
      },
    ],
    tickets: [],
  },
  report_vending: {
    sales: 557,
    sales_prior: 0,
    units: 169,
    purchases: 5,
    average_purchase: 111.4,
    issued: 4,
    failed: 1,
    pending: 0,
    refunded: 0,
    refunded_amount: 0,
    payment_failed: 0,
    months: [{ month: '2026-12-01', sales: 557, units: 169, failed: 1 }],
    by_property: [{ id: 'd1', name: 'Sunrise Apartments', sales: 557, units: 169, purchases: 5 }],
    no_purchase_meters: [],
    low_balance: [],
    tariff_issues: [],
    revenue_protection: [{ ...alert, status: 'open' }],
    properties: [{ id: 'd1', name: 'Sunrise Apartments' }],
    row_count: 0,
    rows: [],
  },
  list_tenants: {
    total: 1,
    with_portal: 0,
    without_home: 0,
    rows: [
      {
        id: 'c2',
        name: 'Thabo Mokoena',
        email: 'thabo@example.test',
        phone: '+27820000002',
        status: 'active',
        portal: 'invited',
        property_id: 'd2',
        property_name: 'Karoo Office',
        meter_id: 'e2',
        serial_number: 'MTR-0002',
        sts_meter_number: null,
        starts_on: '2026-11-03',
        past_homes: 0,
      },
    ],
  },
}

async function violations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    where: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
  }))
}

for (const [path, role, heading] of PAGES) {
  test(`${path}${role ? ` (${role})` : ''} has no accessibility problems`, async ({ page }) => {
    await mockBackend(page, {
      role,
      rpc: RPC,
      tables: {
        ticket_categories: [
          { id: 't1', key: 'general', label: 'General question', is_active: true, position: 10 },
        ],
      },
    })
    await page.goto(path)
    await expect(
      page.getByRole('heading', { name: new RegExp(heading, 'i') }).first(),
    ).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(await violations(page)).toEqual([])
  })
}

test('keyboard users can see where they are', async ({ page }) => {
  await mockBackend(page)
  await page.goto('/login')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  const focused = page.locator(':focus')
  await expect(focused).toBeVisible()
  // A visible focus ring: an outline or a box shadow.
  const ring = await focused.evaluate((el) => {
    const s = getComputedStyle(el)
    return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'
  })
  expect(ring).toBe(true)
})

test('placeholder text meets WCAG AA contrast on the search field', async ({ page }) => {
  await mockBackend(page, { role: 'manager' })
  await page.goto('/customers')
  const search = page.getByPlaceholder('Name, email, company or phone')
  await expect(search).toBeVisible()

  const contrast = await search.evaluate((element) => {
    const parse = (value: string) => {
      const channels = value
        .match(/[0-9.]+/g)
        ?.slice(0, 3)
        .map(Number)
      if (!channels || channels.length !== 3) throw new Error(`Unexpected CSS colour: ${value}`)
      return channels.map((channel) => {
        const normalized = channel / 255
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
      })
    }
    const luminance = (value: string) => {
      const [red, green, blue] = parse(value)
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
    const placeholder = getComputedStyle(element, '::placeholder').color
    const background = getComputedStyle(element).backgroundColor
    const [lighter, darker] = [luminance(placeholder), luminance(background)].sort((a, b) => b - a)
    return (lighter + 0.05) / (darker + 0.05)
  })

  expect(contrast).toBeGreaterThanOrEqual(4.5)
})
