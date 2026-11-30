# Umbane CRM — Product Requirements Document (PRD)

**Project:** Umbane CRM  
**Repository:** https://github.com/eliasmtisie4321/UMBANE2026  
**Live application:** https://umbane2026.vercel.app  
**Document status:** Consolidated project PRD (prepared for project review)  
**Last updated:** 1 December 2026

## 1. Product overview

Umbane CRM is a web-based customer relationship and operations management platform for a South African business that manages electricity metering and related services across residential, commercial and industrial properties.

The product brings customer records, properties, electricity meters and readings, sales, invoices, stock, support, team operations, communications and reporting into one application. The goal is to replace fragmented spreadsheets and disconnected workflows with a role-aware system of record.

## 2. Problem statement

A business managing customers, properties, meters and service work needs reliable information across several connected activities. When these activities are kept in separate tools, staff can duplicate records, lose track of meter history, miss follow-ups, miscalculate balances, lack visibility into assigned work and struggle to report on operations.

Umbane provides a shared workflow while protecting customer and business data through role-based access and database-enforced permissions.

## 3. Goals and success criteria

### Product goals
- Maintain a consistent customer and property register.
- Track meters, readings, consumption, maintenance and replacements.
- Manage leads, orders, invoices, payments and stock.
- Give customers a controlled portal for their own information and support.
- Assign work to employees and retain proof-of-work updates.
- Centralise communication history and connected provider integrations.
- Give managers operational visibility through reports, dashboards and automations.
- Enforce data access rules in the database, not only in the user interface.

### Success indicators
- Staff can complete the core customer-to-service workflow in one application.
- A customer can sign in and see only their own permitted records.
- A user cannot read or change another business's data by altering a request.
- Invoice totals, stock movements, meter consumption and permissions are checked by database logic.
- Key user journeys and database rules are covered by automated tests.
- A production deployment can be checked with the repository's verification process.

## 4. Users and roles

| Role | Main responsibilities | Access summary |
| --- | --- | --- |
| Administrator | Business owner/system administrator | Full business administration, users, integrations, privacy and audit |
| Manager | Operational management | Customers, sales, stock, work, reports, marketing and most settings |
| Staff | Day-to-day service delivery | Operational records and assigned work allowed by policy |
| Client | Customer self-service | Own properties, meters, invoices and support tickets |

The database uses Supabase Row Level Security (RLS) as the enforcement boundary. The frontend mirrors permissions for usability but is not the security boundary. Detailed rules are documented in [PERMISSIONS.md](PERMISSIONS.md).

## 5. Functional requirements

### 5.1 Authentication and account access
- Users can sign in and manage their own password/security settings.
- New account requests are submitted for administrator approval; an unapproved signup must not receive business access.
- Administrators can invite users, assign roles, deactivate access and manage invitations.
- Deactivated users lose access.

### 5.2 Dashboard and navigation
- Provide role-aware dashboards and navigation.
- Show relevant operational summaries, upcoming work and recent activity.
- Provide global search limited to records the signed-in user may access.
- Provide Quick Add shortcuts only for actions permitted to the user's role.

### 5.3 Customers and properties
- Maintain individual and business customer profiles.
- Link customers to one or more properties.
- Capture relevant contact, address, consent and account information.
- Detect likely duplicate customer/property records.
- Support customer profile history and privacy workflows.
- Clients can view only their own linked records.

### 5.4 Electricity and meter management
- Register meters against properties and retain meter identifiers and status.
- Capture dated meter readings and identify unusual use.
- Calculate consumption from consecutive readings and provide monthly views/estimates with clear labels.
- Schedule and track maintenance work.
- Support meter replacement and retirement while preserving historical records.
- Do not imply tariff-based rand estimates where tariff data is not available.

### 5.5 Leads, sales and orders
- Track leads through a defined pipeline from new enquiry to conversion or loss.
- Record activities and reasons for lost leads.
- Convert qualified leads to customers while avoiding duplicate customer records.
- Create orders with product or service lines, quantities, discounts and VAT rules.
- Track order status and retain status history.
- Record sales from fulfilled orders according to database rules.

### 5.6 Invoices and payments
- Create draft invoices and issue sequentially numbered invoices.
- Calculate subtotal, discount, VAT and total consistently.
- Lock issued invoices from ordinary editing.
- Record partial and full payments and derive invoice balance/status.
- Generate downloadable invoice PDFs.
- Apply cancellation and correction rules without silently rewriting issued financial records.

### 5.7 Inventory
- Maintain product catalogue and stock on hand.
- Record stock received, returned and adjusted with traceable movements.
- Provide low-stock visibility.
- Link stock reduction to the supported fulfilment workflow.
- Preserve movement history rather than allowing arbitrary edits.

### 5.8 Support tickets
- Allow clients to open and follow their own support tickets.
- Allow authorised staff to assign, prioritise and update tickets.
- Support customer replies, internal notes and attachments.
- Ensure clients never see internal notes or staff-only information.
- Retain status and message history.

### 5.9 Team and task management
- Maintain employee records and role assignments.
- Allow authorised managers to create and assign tasks.
- Let assigned staff update progress and submit notes/photos as proof of work.
- Retain task status history and support reassignment by authorised roles.
- Notify relevant users about task activity and due dates.

### 5.10 Calendar
- Display appointments and relevant task, maintenance and invoice dates.
- Support agenda and calendar views.
- Allow each user to connect their own Google Calendar where enabled.
- Keep personal calendar connection credentials private.

### 5.11 Communications and integrations
- Centralise communication records and delivery status.
- Support email and configured channels such as SMS, WhatsApp Business and approved social providers.
- Provide templates and relevant customer context.
- Verify channel consent and recipient details before dispatch.
- Keep provider credentials server-side and never expose secret keys in the browser.
- Process provider webhooks securely and record delivery outcomes.
- Provide a Share workflow for supported content and channels.
- Distinguish configured integrations from channels that are unavailable or not yet configured.

### 5.12 Marketing
- Allow authorised managers/administrators to prepare and publish approved public business posts using configured providers.
- Do not include private customer records or private documents in public posts.
- Respect provider permissions and account connection status.

### 5.13 Reports
- Provide management reports for customers, properties, electricity, sales, revenue, inventory, support and team operations.
- Support CSV/PDF exports where implemented.
- Keep report access restricted to the intended roles and the current business.

### 5.14 Notifications and automations
- Provide in-app notifications and configured email notifications.
- Allow personal notification preferences.
- Support controlled operational automations such as overdue invoice, task and maintenance reminders.
- Keep automation history and action logs auditable.
- Run scheduled work through protected server-side functions.

### 5.15 Settings, audit and privacy
- Manage business profile, tax/invoice settings, categories, roles, integrations and notification options.
- Record important changes in an administrator-accessible audit log.
- Support configured data-retention rules and customer privacy/erasure workflows.
- Preserve legally and operationally required financial and service history.

## 6. Non-functional requirements

### Security and privacy
- Enforce tenant/business boundaries using database constraints and RLS.
- Keep service-role keys and third-party credentials exclusively on the server.
- Validate privileged operations and webhooks server-side.
- Apply least-privilege access for administrator, manager, staff and client roles.
- Handle personal information according to applicable South African privacy obligations, including POPIA.
- Avoid storing secrets in source control, browser bundles, screenshots or documentation.

### Reliability and data integrity
- Enforce key business rules in database constraints, functions and triggers.
- Use transactional operations for workflows that must succeed or fail together.
- Use idempotency for message dispatch and retry-sensitive operations.
- Preserve important histories instead of overwriting financial, stock or meter events.

### Usability and accessibility
- Provide clear validation, loading, empty, success and failure states.
- Support desktop and mobile layouts.
- Use consistent navigation, forms, tables and feedback patterns.
- Include automated accessibility checks for key journeys.

### Maintainability and quality
- Use TypeScript and a modular React application.
- Keep business logic and provider adapters organised and testable.
- Run lint, typecheck, unit/screen tests, database tests, production build and end-to-end tests in CI.
- Document migrations, environment configuration and operational procedures.

## 7. Technical approach

The current repository implements a React 19 + TypeScript single-page application built with Vite and Tailwind CSS, Supabase (Postgres, Auth and Storage), and Vercel server functions. The browser uses the public Supabase anon key and relies on RLS. Privileged server operations use server-only secrets.

See [ARCHITECTURE.md](ARCHITECTURE.md), [ENVIRONMENT.md](ENVIRONMENT.md), [INTEGRATIONS.md](INTEGRATIONS.md) and [PERMISSIONS.md](PERMISSIONS.md) for implementation detail.

## 8. Key constraints and assumptions

- The initial product is designed around a single operating business while keeping the data model business-scoped.
- Provider integrations require the business's own provider account, credentials and permissions.
- Google Calendar connections are per user.
- Electricity consumption calculations depend on recorded readings; tariff-based cost calculations require tariff data and are outside a simple kWh calculation.
- Features described in this PRD should be assessed against the deployed application and current code; this document is a consolidated product specification, not a claim that every possible enhancement is complete.

## 9. Out of scope / future direction

Potential future work includes deeper AI-assisted automation, forecasting, intelligent operational recommendations, additional provider integrations and expanded mobile distribution. These should be scoped as separate releases with explicit data, privacy, reliability and acceptance requirements.

## 10. Acceptance criteria

A release is acceptable when:
1. The application builds and deploys successfully.
2. CI quality gates pass or any exceptions are explicitly documented.
3. Critical database and RLS tests pass.
4. Role-based user journeys are verified.
5. Core business calculations are covered by tests.
6. Sensitive values remain server-side.
7. Production verification is completed and any known limitations are recorded.
