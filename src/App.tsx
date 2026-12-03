import { lazyScreen } from '@/utils/lazyScreen'
import type { ReactElement } from 'react'
import { Route, Routes } from 'react-router-dom'
import { toPortalPath } from '@/auth/portals'
import { PortalShell } from '@/layouts/PortalShell'
import { ProtectedShell } from '@/layouts/ProtectedShell'
import { NAV_ITEMS } from '@/layouts/navItems'
import ComingSoonScreen from '@/screens/ComingSoonScreen'
import CreateAccountScreen from '@/screens/CreateAccountScreen'
import ForgotPasswordScreen from '@/screens/ForgotPasswordScreen'
import LoginScreen from '@/screens/LoginScreen'
import NotFoundScreen from '@/screens/NotFoundScreen'
import ResetPasswordScreen from '@/screens/ResetPasswordScreen'
import TenantSignUpScreen from '@/screens/TenantSignUpScreen'
import WelcomeScreen from '@/screens/WelcomeScreen'

// Each signed-in screen is its own chunk, loaded the first time it is opened, so the app starts
// with only what the sign-in page and the shell need (see docs/QA.md).
const NotificationSettingsScreen = lazyScreen(() => import('@/screens/NotificationSettingsScreen'))
const NotificationsScreen = lazyScreen(() => import('@/screens/NotificationsScreen'))
const AutomationDetailScreen = lazyScreen(
  () => import('@/screens/automations/AutomationDetailScreen'),
)
const AutomationsScreen = lazyScreen(() => import('@/screens/automations/AutomationsScreen'))
const OverviewScreen = lazyScreen(() => import('@/screens/OverviewScreen'))
const CustomerReportScreen = lazyScreen(() => import('@/screens/reports/CustomerReportScreen'))
const ElectricityReportScreen = lazyScreen(
  () => import('@/screens/reports/ElectricityReportScreen'),
)
const InventoryReportScreen = lazyScreen(() => import('@/screens/reports/InventoryReportScreen'))
const PropertyReportScreen = lazyScreen(() => import('@/screens/reports/PropertyReportScreen'))
const ReportsScreen = lazyScreen(() => import('@/screens/reports/ReportsScreen'))
const RevenueReportScreen = lazyScreen(() => import('@/screens/reports/RevenueReportScreen'))
const SalesReportScreen = lazyScreen(() => import('@/screens/reports/SalesReportScreen'))
const SupportReportScreen = lazyScreen(() => import('@/screens/reports/SupportReportScreen'))
const TeamReportScreen = lazyScreen(() => import('@/screens/reports/TeamReportScreen'))
const CommunicationsScreen = lazyScreen(
  () => import('@/screens/communications/CommunicationsScreen'),
)
const MessageDetailScreen = lazyScreen(() => import('@/screens/communications/MessageDetailScreen'))
const TemplatesScreen = lazyScreen(() => import('@/screens/communications/TemplatesScreen'))
const CustomerProfileScreen = lazyScreen(() => import('@/screens/customers/CustomerProfileScreen'))
const EditCustomerScreen = lazyScreen(() =>
  import('@/screens/customers/CustomerFormScreen').then((m) => ({ default: m.EditCustomerScreen })),
)
const NewCustomerScreen = lazyScreen(() =>
  import('@/screens/customers/CustomerFormScreen').then((m) => ({ default: m.NewCustomerScreen })),
)
const CustomersScreen = lazyScreen(() => import('@/screens/customers/CustomersScreen'))
const EditInvoiceScreen = lazyScreen(() =>
  import('@/screens/invoices/InvoiceFormScreen').then((m) => ({ default: m.EditInvoiceScreen })),
)
const NewInvoiceScreen = lazyScreen(() =>
  import('@/screens/invoices/InvoiceFormScreen').then((m) => ({ default: m.NewInvoiceScreen })),
)
const InvoiceDetailScreen = lazyScreen(() => import('@/screens/invoices/InvoiceDetailScreen'))
const InvoicesScreen = lazyScreen(() => import('@/screens/invoices/InvoicesScreen'))
const PaymentsScreen = lazyScreen(() => import('@/screens/invoices/PaymentsScreen'))
const InvoiceSettingsScreen = lazyScreen(() => import('@/screens/settings/InvoiceSettingsScreen'))
const AccountSecurityScreen = lazyScreen(() => import('@/screens/account/AccountSecurityScreen'))
const AuditLogScreen = lazyScreen(() => import('@/screens/settings/AuditLogScreen'))
const BusinessProfileScreen = lazyScreen(() => import('@/screens/settings/BusinessProfileScreen'))
const CategoriesScreen = lazyScreen(() => import('@/screens/settings/CategoriesScreen'))
const PrivacyScreen = lazyScreen(() => import('@/screens/settings/PrivacyScreen'))
const RolesScreen = lazyScreen(() => import('@/screens/settings/RolesScreen'))
const SettingsScreen = lazyScreen(() => import('@/screens/settings/SettingsScreen'))
const IntegrationsScreen = lazyScreen(() => import('@/screens/settings/IntegrationsScreen'))
const MarketingScreen = lazyScreen(() => import('@/screens/marketing/MarketingScreen'))
const CalendarScreen = lazyScreen(() => import('@/screens/calendar/CalendarScreen'))
const InventoryHistoryScreen = lazyScreen(
  () => import('@/screens/inventory/InventoryHistoryScreen'),
)
const InventoryScreen = lazyScreen(() => import('@/screens/inventory/InventoryScreen'))
const ProductDetailScreen = lazyScreen(() => import('@/screens/inventory/ProductDetailScreen'))
const EditProductScreen = lazyScreen(() =>
  import('@/screens/inventory/ProductFormScreen').then((m) => ({ default: m.EditProductScreen })),
)
const NewProductScreen = lazyScreen(() =>
  import('@/screens/inventory/ProductFormScreen').then((m) => ({ default: m.NewProductScreen })),
)
const LeadDetailScreen = lazyScreen(() => import('@/screens/leads/LeadDetailScreen'))
const EditLeadScreen = lazyScreen(() =>
  import('@/screens/leads/LeadFormScreen').then((m) => ({ default: m.EditLeadScreen })),
)
const NewLeadScreen = lazyScreen(() =>
  import('@/screens/leads/LeadFormScreen').then((m) => ({ default: m.NewLeadScreen })),
)
const LeadsScreen = lazyScreen(() => import('@/screens/leads/LeadsScreen'))
const OrderDetailScreen = lazyScreen(() => import('@/screens/orders/OrderDetailScreen'))
const EditOrderScreen = lazyScreen(() =>
  import('@/screens/orders/OrderFormScreen').then((m) => ({ default: m.EditOrderScreen })),
)
const NewOrderScreen = lazyScreen(() =>
  import('@/screens/orders/OrderFormScreen').then((m) => ({ default: m.NewOrderScreen })),
)
const OrdersScreen = lazyScreen(() => import('@/screens/orders/OrdersScreen'))
const MaintenanceScreen = lazyScreen(() => import('@/screens/meters/MaintenanceScreen'))
const MeterDetailScreen = lazyScreen(() => import('@/screens/meters/MeterDetailScreen'))
const EditMeterScreen = lazyScreen(() =>
  import('@/screens/meters/MeterFormScreen').then((m) => ({ default: m.EditMeterScreen })),
)
const NewMeterScreen = lazyScreen(() =>
  import('@/screens/meters/MeterFormScreen').then((m) => ({ default: m.NewMeterScreen })),
)
const MetersScreen = lazyScreen(() => import('@/screens/meters/MetersScreen'))
const RecordReadingScreen = lazyScreen(() => import('@/screens/meters/RecordReadingScreen'))
const PropertiesScreen = lazyScreen(() => import('@/screens/properties/PropertiesScreen'))
const SupportTicketsScreen = lazyScreen(() => import('@/screens/support/SupportTicketsScreen'))
const TicketDetailScreen = lazyScreen(() => import('@/screens/support/TicketDetailScreen'))
const EditTicketScreen = lazyScreen(() =>
  import('@/screens/support/TicketFormScreen').then((m) => ({ default: m.EditTicketScreen })),
)
const NewTicketScreen = lazyScreen(() =>
  import('@/screens/support/TicketFormScreen').then((m) => ({ default: m.NewTicketScreen })),
)
const TaskDetailScreen = lazyScreen(() => import('@/screens/tasks/TaskDetailScreen'))
const EditTaskScreen = lazyScreen(() =>
  import('@/screens/tasks/TaskFormScreen').then((m) => ({ default: m.EditTaskScreen })),
)
const NewTaskScreen = lazyScreen(() =>
  import('@/screens/tasks/TaskFormScreen').then((m) => ({ default: m.NewTaskScreen })),
)
const TasksScreen = lazyScreen(() => import('@/screens/tasks/TasksScreen'))
const EmployeeProfileScreen = lazyScreen(() => import('@/screens/team/EmployeeProfileScreen'))
const EditEmployeeScreen = lazyScreen(() =>
  import('@/screens/team/EmployeeFormScreen').then((m) => ({ default: m.EditEmployeeScreen })),
)
const NewEmployeeScreen = lazyScreen(() =>
  import('@/screens/team/EmployeeFormScreen').then((m) => ({ default: m.NewEmployeeScreen })),
)
const TeamScreen = lazyScreen(() => import('@/screens/team/TeamScreen'))
const SupplyGroupsScreen = lazyScreen(() => import('@/screens/electricity/SupplyGroupsScreen'))
const TariffsScreen = lazyScreen(() => import('@/screens/electricity/TariffsScreen'))
const BuyElectricityScreen = lazyScreen(() => import('@/screens/electricity/BuyElectricityScreen'))
const PurchasesScreen = lazyScreen(() => import('@/screens/electricity/PurchasesScreen'))
const ElectricityDashboardScreen = lazyScreen(
  () => import('@/screens/electricity/ElectricityDashboardScreen'),
)
const TenantUsageScreen = lazyScreen(() => import('@/screens/electricity/TenantUsageScreen'))
const VendingReportScreen = lazyScreen(() => import('@/screens/reports/VendingReportScreen'))
const TenantsScreen = lazyScreen(() => import('@/screens/tenants/TenantsScreen'))
const NewTariffScreen = lazyScreen(() =>
  import('@/screens/electricity/TariffFormScreen').then((m) => ({ default: m.NewTariffScreen })),
)
const EditTariffScreen = lazyScreen(() =>
  import('@/screens/electricity/TariffFormScreen').then((m) => ({ default: m.EditTariffScreen })),
)
const PropertyDetailScreen = lazyScreen(() => import('@/screens/properties/PropertyDetailScreen'))
const EditPropertyScreen = lazyScreen(() =>
  import('@/screens/properties/PropertyFormScreen').then((m) => ({
    default: m.EditPropertyScreen,
  })),
)
const NewPropertyScreen = lazyScreen(() =>
  import('@/screens/properties/PropertyFormScreen').then((m) => ({ default: m.NewPropertyScreen })),
)

// Sections that have real screens; every other nav item still shows the placeholder.
const BUILT = [
  '/customers',
  '/properties',
  '/electricity-meters',
  '/electricity/supply-groups',
  '/electricity/tariffs',
  '/electricity/buy',
  '/electricity/purchases',
  '/electricity/overview',
  '/electricity/usage',
  '/leads',
  '/sales-orders',
  '/invoices',
  '/inventory',
  '/support-tickets',
  '/notifications',
  '/team',
  '/tasks',
  '/communications',
  '/reports',
  '/automations',
  '/settings',
  '/marketing',
  '/calendar',
]

// The CRM's pages. The administrator portal shows them at these addresses; the employee and tenant
// portals show the same pages under their own addresses (src/auth/portals.ts).
const CRM_PAGES: [string, ReactElement][] = [
  ['/', <OverviewScreen />],
  ['/customers', <CustomersScreen />],
  ['/customers/new', <NewCustomerScreen />],
  ['/customers/:id', <CustomerProfileScreen />],
  ['/customers/:id/edit', <EditCustomerScreen />],
  ['/tenants', <TenantsScreen />],
  ['/properties', <PropertiesScreen />],
  ['/properties/new', <NewPropertyScreen />],
  ['/properties/:id', <PropertyDetailScreen />],
  ['/properties/:id/edit', <EditPropertyScreen />],
  ['/electricity-meters', <MetersScreen />],
  ['/electricity-meters/new', <NewMeterScreen />],
  ['/electricity-meters/maintenance', <MaintenanceScreen />],
  ['/electricity-meters/readings/new', <RecordReadingScreen />],
  ['/electricity-meters/:id', <MeterDetailScreen />],
  ['/electricity-meters/:id/edit', <EditMeterScreen />],
  ['/electricity/supply-groups', <SupplyGroupsScreen />],
  ['/electricity/tariffs', <TariffsScreen />],
  ['/electricity/tariffs/new', <NewTariffScreen />],
  ['/electricity/tariffs/:id', <EditTariffScreen />],
  ['/electricity/buy', <BuyElectricityScreen />],
  ['/electricity/purchases', <PurchasesScreen />],
  ['/electricity/overview', <ElectricityDashboardScreen />],
  ['/electricity/usage', <TenantUsageScreen />],
  ['/leads', <LeadsScreen />],
  ['/leads/new', <NewLeadScreen />],
  ['/leads/:id', <LeadDetailScreen />],
  ['/leads/:id/edit', <EditLeadScreen />],
  ['/sales-orders', <OrdersScreen />],
  ['/sales-orders/new', <NewOrderScreen />],
  ['/sales-orders/:id', <OrderDetailScreen />],
  ['/sales-orders/:id/edit', <EditOrderScreen />],
  ['/invoices', <InvoicesScreen />],
  ['/invoices/new', <NewInvoiceScreen />],
  ['/invoices/payments', <PaymentsScreen />],
  ['/invoices/:id', <InvoiceDetailScreen />],
  ['/invoices/:id/edit', <EditInvoiceScreen />],
  ['/inventory', <InventoryScreen />],
  ['/inventory/new', <NewProductScreen />],
  ['/inventory/history', <InventoryHistoryScreen />],
  ['/inventory/:id', <ProductDetailScreen />],
  ['/inventory/:id/edit', <EditProductScreen />],
  ['/support-tickets', <SupportTicketsScreen />],
  ['/support-tickets/new', <NewTicketScreen />],
  ['/support-tickets/:id', <TicketDetailScreen />],
  ['/support-tickets/:id/edit', <EditTicketScreen />],
  ['/notifications', <NotificationsScreen />],
  ['/notifications/settings', <NotificationSettingsScreen />],
  ['/automations', <AutomationsScreen />],
  ['/automations/:key', <AutomationDetailScreen />],
  ['/team', <TeamScreen />],
  ['/team/new', <NewEmployeeScreen />],
  ['/team/:id', <EmployeeProfileScreen />],
  ['/team/:id/edit', <EditEmployeeScreen />],
  ['/tasks', <TasksScreen />],
  ['/tasks/new', <NewTaskScreen />],
  ['/tasks/:id', <TaskDetailScreen />],
  ['/tasks/:id/edit', <EditTaskScreen />],
  ['/communications', <CommunicationsScreen />],
  ['/communications/templates', <TemplatesScreen />],
  ['/communications/:id', <MessageDetailScreen />],
  ['/reports', <ReportsScreen />],
  ['/reports/customers', <CustomerReportScreen />],
  ['/reports/properties', <PropertyReportScreen />],
  ['/reports/electricity', <ElectricityReportScreen />],
  ['/reports/vending', <VendingReportScreen />],
  ['/reports/sales', <SalesReportScreen />],
  ['/reports/revenue', <RevenueReportScreen />],
  ['/reports/inventory', <InventoryReportScreen />],
  ['/reports/support', <SupportReportScreen />],
  ['/reports/team', <TeamReportScreen />],
  ['/settings', <SettingsScreen />],
  ['/settings/invoicing', <InvoiceSettingsScreen />],
  ['/settings/business', <BusinessProfileScreen />],
  ['/settings/categories', <CategoriesScreen />],
  ['/settings/roles', <RolesScreen />],
  ['/settings/audit', <AuditLogScreen />],
  ['/settings/privacy', <PrivacyScreen />],
  ['/settings/integrations', <IntegrationsScreen />],
  ['/marketing', <MarketingScreen />],
  ['/calendar', <CalendarScreen />],
  ['/account/security', <AccountSecurityScreen />],
  ['*', <NotFoundScreen />],
]

const crmRoutes = CRM_PAGES.map(([path, element]) =>
  path === '/' ? (
    <Route key="index" index element={element} />
  ) : (
    <Route key={path} path={path} element={element} />
  ),
)

/** The CRM's pages at the portal's own addresses; pages the portal does not offer are left out. */
const portalRoutes = (portal: 'employee' | 'tenant') =>
  CRM_PAGES.flatMap(([path, element]) => {
    const at = toPortalPath(portal, path)
    return at ? [<Route key={at} path={at} element={element} />] : []
  })

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginScreen />} />
      <Route path="/create-account" element={<CreateAccountScreen />} />
      <Route path="/forgot-password" element={<ForgotPasswordScreen />} />
      <Route path="/reset-password" element={<ResetPasswordScreen />} />
      <Route path="/welcome" element={<WelcomeScreen />} />
      <Route element={<ProtectedShell />}>
        {crmRoutes}
        {NAV_ITEMS.filter((i) => i.to !== '/' && !BUILT.includes(i.to)).map((item) => (
          <Route
            key={item.to}
            path={`${item.to}/*`}
            element={<ComingSoonScreen title={item.label} />}
          />
        ))}
        <Route path="*" element={<NotFoundScreen />} />
      </Route>
      <Route path="/employee/login" element={<LoginScreen portal="employee" />} />
      <Route path="/tenant/login" element={<LoginScreen portal="tenant" />} />
      <Route path="/tenant/sign-up" element={<TenantSignUpScreen />} />
      <Route element={<PortalShell portal="employee" />}>
        {portalRoutes('employee')}
        <Route path="/employee/*" element={<NotFoundScreen />} />
      </Route>
      <Route element={<PortalShell portal="tenant" />}>
        {portalRoutes('tenant')}
        <Route path="/tenant/*" element={<NotFoundScreen />} />
      </Route>
    </Routes>
  )
}
