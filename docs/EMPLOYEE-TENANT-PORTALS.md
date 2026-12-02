# Employee and tenant portal experience

**Status:** Design proposal  
**Branch:** `feature/employee-tenant-portals`  
**Scope:** Extend the existing Team & Tasks, Support Tickets, Client portal, Notifications, Electricity & Meters, and Communications modules. This is not a second task or customer system.

## 1. Product direction

Umbane will provide two focused role experiences:

- **Employee workspace (Staff):** a mobile-first place to receive assigned work, understand what is required, communicate with the team, submit progress and proof, and see what needs attention.
- **Tenant workspace (Client):** a self-service place to access only the customer's registered property and associated utility records, purchase eligible utilities, follow purchases, and raise or track service requests.

The existing Administrator and Manager workspace remains the operational control centre. Managers and administrators create and assign tasks, review completed work, manage customer/property/meter records, and monitor activity.

## 2. Reuse existing foundations

| Existing foundation | Portal use |
| --- | --- |
| `profiles.role` | Keep the existing `staff` and `client` roles. “Employee” and “Tenant” are product-facing labels, not new database roles. |
| `customers.profile_id` | Resolve a signed-in client to their customer record. |
| Customer/property/meter relationships | Determine which properties and meters the client can see. Do not trust IDs supplied by the browser without checking ownership in the database. |
| Team tasks | Staff see only assigned tasks; managers/administrators retain the full task-management view. |
| Task updates and private task attachments | Reuse progress updates and proof-of-work photos. |
| Support tickets and messages | Reuse client ticket creation, team assignment, public replies and private internal notes. |
| Notifications | Extend existing in-app notifications; add sound/browser notification preferences without weakening server-side recipient checks. |
| Communications / Share | Reuse configured channels for task sharing and customer messages. |
| Existing meter and electricity records | Reuse registered meter/property links; do not create duplicate meter records for purchasing. |

## 3. Employee workspace

### 3.1 Navigation

1. My Work
2. My Tasks
3. Messages
4. Notifications
5. My Profile

The staff role must not see the administrator/manager Team directory, reports, business settings, integrations management, audit log or unassigned tasks.

### 3.2 My Work dashboard

Show:
- Open tasks assigned to the signed-in employee.
- Tasks due today and overdue tasks.
- Recently updated tasks.
- Unread messages/notifications.
- Quick access to the next due task.

Each task card shows reference, title, property/customer context (only what is needed), priority, due date and status. Use clear empty, loading and error states.

### 3.3 Task detail

The task detail screen should be structured as:

1. **Header:** task reference, title, priority, current status and due date.
2. **Assignment:** assigned employee and task creator.
3. **Work location:** linked property and customer; show only permitted contact/location information.
4. **Instructions:** full task description and any checklist/instructions supplied by the manager.
5. **Progress timeline:** immutable status and update history.
6. **Conversation:** task-related updates/messages visible to authorised participants.
7. **Proof of work:** uploaded images/documents with secure, expiring access.
8. **Actions:** Start, Pause (where supported by the current task state), Add Update, Upload Proof, Submit Completion.

Staff may change the status of their own assigned tasks and add progress updates/files. They may not change task title, due date, priority, property/customer links, assignee, or cancel/reopen tasks. Existing database rules remain authoritative.

### 3.4 Completion and review

- If proof is required, completion is blocked until the required photo is attached.
- Employee submits a completion note and any required evidence.
- Task moves to Completed according to the existing task state machine.
- The task creator is notified.
- Manager/administrator reviews the work. If more work is needed, an authorised manager reopens the task and records the reason/instructions.
- Preserve all prior updates, evidence and status history.

Do not introduce an employee “accept/reject assignment” action unless the task database state machine is deliberately extended and tested. Assignment is already the manager's responsibility.

### 3.5 Task sharing

Managers and administrators can share a task from its detail page using the existing Share/Communications workflow:
- In-app notification/link for the assigned employee.
- Email or WhatsApp where the business has a configured, authorised integration.
- Copy link for manual sharing.

The shared URL must be an authenticated deep link to the task inside Umbane. It must not contain task instructions, customer data, attachments or a bearer credential. On open:
1. If signed out, redirect to sign-in and preserve the intended destination.
2. After sign-in, re-check that the user is the assignee or an authorised manager/administrator.
3. If unauthorised, show an access-denied page without revealing whether sensitive task details exist.

A share action sends a link, not a copy of confidential task contents. Respect customer communication consent and provider rules for outbound messages.

## 4. Employee notifications and alerts

Required notification events:
- New task assigned.
- Task due soon / overdue (only when a reliable scheduled trigger exists).
- New task message or progress request.
- Task reassigned or reopened.
- Manager comment/review response.

Delivery layers:
1. Persist an in-app notification for the intended recipient.
2. Show an unread badge and notification centre entry.
3. Play an alert sound for new task/message events when the user has enabled sound and the browser/app permits playback.
4. Use browser/device notifications only after explicit browser permission.
5. Email/WhatsApp delivery is optional and depends on configured providers, user preferences, consent and delivery status.

Important limitations:
- Browsers and mobile operating systems can block sound/autoplay, background notifications or permission prompts. The UI must not promise guaranteed loud alerts.
- Provide a sound test, volume/on-off preference and quiet-hours option.
- Never play sound for the user's own actions.
- Do not expose message contents on a locked-screen notification by default; use a generic alert with a deep link.
- Notification records are created by trusted database/server logic, not by a client-side event handler.

## 5. Tenant workspace

### 5.1 Navigation

1. Home
2. My Properties
3. Electricity
4. Water
5. Purchases & Receipts
6. Complaints & Support
7. Messages
8. Notifications
9. My Account

Only show modules that have a usable data source and are enabled for the business. If water billing/metering is not implemented, show a clear “Not available yet” state rather than fabricated readings or balances.

### 5.2 Tenant home

Show:
- Registered property/properties.
- Linked active electricity meter(s).
- Recent utility purchases and receipts.
- Open support tickets and latest updates.
- Relevant notices from the property/business manager.

The client can only view their own customer record, properties, meters, invoices, purchases, tickets and messages. Internal notes, employee profiles, task management, other tenants' data, and business-wide reports are never returned to the client.

### 5.3 Property and meter selection

- Resolve the customer from the authenticated profile on the server/database.
- List only properties linked to that customer.
- List only active meters belonging to a selected, accessible property.
- Show meter identifier in a privacy-conscious way (mask where appropriate).
- Never allow a client to make a purchase by submitting an arbitrary meter ID.

If the business later needs formal tenancy periods, multiple tenants per property, owner/tenant distinctions or move-in/move-out history, introduce an explicit occupancy/tenancy model through a separately reviewed migration. Do not infer that model from the current customer-property relationship.

## 6. Tenant utility purchasing

### 6.1 Purchase flow

1. Tenant opens Electricity and chooses one of their registered properties.
2. Tenant chooses an active meter linked to that property.
3. Tenant enters an amount or selects a suggested amount.
4. Review screen displays property, meter, amount, any configured charges and an estimate only where tariff data supports it.
5. Tenant confirms the demo purchase.
6. Umbane records a demo transaction and displays its status and reference.
7. Tenant can view the transaction later under Purchases & Receipts.

### 6.2 Demo-mode guardrails

Until the business has its own required SGC registration and an authorised STS vending provider integration:
- Label the flow and every result clearly as **DEMO**.
- State that demo references are not redeemable STS tokens.
- Do not claim that electricity has been loaded onto the meter.
- Do not represent a simulated payment as money received.
- Do not settle real debt or update meter credit.
- Keep provider integration behind a future adapter boundary; do not call a provider in demo mode.

The existing prepaid vending foundation in PR #61 remains separate and must not be merged as part of this portal design branch.

### 6.3 Purchase history and support

For each purchase show date/time, property, meter, amount, mode, status, reference and receipt/details. A tenant may raise a support ticket/dispute linked to the relevant purchase if the feature is available. Do not display provider secrets, internal fraud signals or other customers' transaction details.

### 6.4 Security and transaction rules

- Server/database must derive the client/customer identity from the authenticated session.
- Verify property ownership and meter-to-property relationship at transaction time.
- Verify meter is active and belongs to the same business.
- Enforce amount bounds, tariff selection, calculations and idempotency on the server/database.
- Keep payment confirmation and real vending as separate states in a future production flow. A real vend must never occur before confirmed payment and provider authorisation.
- Preserve historical transactions when customer access to a property ends. Revoke future access through the approved relationship/occupancy workflow; do not delete history.

## 7. Complaints and work hand-off

Tenant flow:
1. Tenant creates a support ticket and optionally selects their property and meter.
2. Ticket starts Open and the team receives the existing manager/admin notification.
3. An authorised team member reviews, prioritises and assigns it.
4. If physical work is needed, manager/administrator creates a task linked to the same ticket, customer and property.
5. Assigned employee receives the task notification and completes the work with progress updates and proof.
6. The team posts a customer-visible ticket update and resolution note.
7. Tenant receives an update and can reply. A reply to a resolved ticket follows the existing reopen rule.

Keep internal notes separate from customer-visible replies. Never expose the linked internal task or staff-only discussion to the tenant.

## 8. Role and data access summary

| Capability | Administrator | Manager | Staff / Employee | Client / Tenant |
| --- | --- | --- | --- | --- |
| View all tasks | Yes | Yes | No | No |
| View assigned tasks | Yes | Yes | Own only | No |
| Create/assign tasks | Yes | Yes | No | No |
| Update own assigned task | Yes | Yes | Yes | No |
| Submit proof of work | Yes | Yes | Own assigned task | No |
| Review/reopen completed task | Yes | Yes | No | No |
| View own properties/meters | Business-wide | Business-wide | As permitted for work | Own only |
| Purchase own utility (demo) | Operational oversight | Operational oversight | No | Own eligible meter only |
| Open/reply to support ticket | Yes | Yes | Yes | Own only |
| Read internal notes | Yes | Yes | Yes | Never |
| View business reports/settings | Yes | Most operational areas | No | No |

The database RLS policies and server-side checks are the security boundary. Hiding navigation is not authorisation.

## 9. Technical implementation plan

### Phase A — Audit and align
- Inspect current task, ticket, notification, customer/property/meter and prepaid-vending schemas.
- Confirm existing routes/screens and reuse their services/components.
- Identify missing tenant purchase-history queries and role-specific route gaps.
- Document any required migration before writing UI.

### Phase B — Employee experience
- Build role-specific Staff shell/navigation and My Work dashboard.
- Improve task detail for mobile: instructions, timeline, updates, proof upload and completion.
- Add secure task deep links and sign-in return routing.
- Extend notifications and preferences; add sound/browser alerts with graceful fallback.
- Add tests for assigned-only access, status transitions, proof requirement and notification recipients.

### Phase C — Tenant experience
- Build Client/Tenant shell and home dashboard using existing customer/property/meter relationships.
- Improve property, electricity, purchase history and support entry points.
- Add tenant purchase-history and receipt views for demo transactions.
- Ensure every purchase validates the authenticated customer's property and meter on the server/database.
- Add tests for cross-customer and cross-property access attempts.

### Phase D — Verification
- Run lint, typecheck, unit/screen tests, database/RLS tests, build and relevant Playwright journeys.
- Verify staff cannot open another employee's task by changing the URL.
- Verify tenants cannot access another customer's property, meter, ticket or purchase by changing an ID.
- Verify tenant-facing screens never expose internal notes or staff-only task data.
- Verify demo purchases remain non-redeemable and never alter real meter credit.
- Update screenshots, README and release notes only after the experience is implemented and verified.

## 10. Acceptance criteria

- Staff land in a focused employee workspace and see only their own assigned tasks.
- Staff can start/update/complete their own tasks within existing database rules and upload required proof.
- Managers/admins can share an authenticated task link through supported channels without exposing task data publicly.
- New task/message alerts appear in-app; sound/device alerts respect user and browser permissions.
- Clients land in a tenant-friendly portal and see only their own registered properties and active linked meters.
- Clients can view demo purchase history and receipts and initiate an eligible demo purchase against their own meter.
- Demo purchases are clearly marked simulated and non-redeemable.
- A tenant complaint can be assigned to an employee through the existing ticket-to-task workflow.
- Existing administrator/manager workflows and PR #61 are not unintentionally changed.
- All role, RLS, workflow and production build checks pass before merge.
