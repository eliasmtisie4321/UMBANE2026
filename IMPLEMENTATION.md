# Umbane CRM — Implementation Plan

**Project:** Umbane CRM  
**Repository:** https://github.com/eliasmtisie4321/UMBANE2026  
**Live application:** https://umbane2026.vercel.app  
**Document status:** Consolidated implementation plan for mentor review  
**Last updated:** 1 December 2026

## 1. Delivery approach

Umbane is delivered incrementally. Each phase should leave the application in a working state, with schema changes, permission rules, tests and documentation developed alongside the feature. Database migrations are the source of truth for schema and business rules.

The implementation uses:
- React, TypeScript, Vite and Tailwind CSS for the client.
- Supabase Postgres, Auth and Storage for application data and identity.
- Row Level Security (RLS), constraints, triggers and database functions for data integrity and access control.
- Vercel server functions for privileged actions and provider integrations.
- GitHub Actions for automated quality checks.
- Vitest/Testing Library, PGlite database tests and Playwright end-to-end tests.

## 2. Architecture and repository structure

| Location | Responsibility |
| --- | --- |
| `src/` | React screens, components, services, auth and utilities |
| `shared/` | Code shared by browser and server |
| `api/` | Vercel server functions and protected provider operations |
| `supabase/migrations/` | Ordered schema, RLS, triggers and database functions |
| `supabase/tests/` | Database and permission tests |
| `e2e/` | Playwright end-to-end journeys |
| `scripts/` | Database test runner and production verification |
| `docs/` | Product, architecture, feature and operational documentation |

The browser must not receive the Supabase service-role key or provider secrets. The database enforces the business rules even if a user bypasses the frontend.

## 3. Phase plan

The following phase sequence consolidates the implementation structure and feature areas represented in the repository. Exact issue numbers and merge dates are maintained in GitHub history rather than inferred here.

| Phase | Workstream | Main deliverables | Verification |
| --- | --- | --- | --- |
| 0 | Foundation | React/TypeScript/Vite setup, styling, routing, linting, tests, CI and hosting foundation | Install, lint, typecheck, test and build |
| 1 | Core data and access | Business/profile foundations, authentication, initial schema and RLS | Migration tests and role-isolation tests |
| 2 | Dashboard | Role-aware dashboard, shared navigation and summary views | Screen tests and responsive checks |
| 3 | Customers and properties | Customer records, property records, duplicate handling and client ownership | CRUD, validation and RLS tests |
| 4 | Electricity and meters | Meter registration, readings, consumption, maintenance and replacement | Reading calculations, history and access tests |
| 5 | Leads, sales and orders | Lead pipeline, conversion, order items, status history and sales records | Conversion, totals and transition tests |
| 6 | Invoices and payments | Draft/issued lifecycle, numbering, VAT, payments and PDF generation | Financial calculation and lifecycle tests |
| 7 | Inventory | Product catalogue, stock movements and stock visibility | Stock integrity and permission tests |
| 8 | Support | Tickets, replies, internal notes, assignments and attachments | Client/staff visibility tests |
| 9 | Team and tasks | Employee access, task assignment, progress, proof of work and notifications | Role and workflow tests |
| 10 | Communications | Message queue, templates, delivery status, provider integration and consent checks | Queue, idempotency, webhook and opt-out tests |
| 11 | Reports | Management reports and exports | Role restriction and data-scope tests |
| 12 | Notifications and automations | Preferences, notification events, scheduled actions and run history | Scheduling, idempotency and permission tests |
| 13 | Settings and administration | Business settings, categories, audit and privacy tools | Administrator-only and audit tests |
| 14 | Hardening | Rate limits, production verification and security/operational refinements | Full CI and production verification |
| Follow-on | Calendar, integrations and release refinement | Calendar workflows, provider connections, documentation, QA and release readiness | End-to-end checks and operational review |

**Note:** This table is a readable high-level roadmap. The migration filenames, feature documentation and Git history are the detailed record of what exists in the repository. Where the phase label above differs from an older issue or commit label, use the code and migration history as the authoritative implementation evidence.

## 4. Engineering workflow

For each feature:
1. Define user stories, acceptance criteria and permission requirements.
2. Review data model changes and add an ordered migration.
3. Implement database constraints, functions, triggers and RLS policies.
4. Write or update database tests for authorised and unauthorised roles.
5. Implement typed service functions and server endpoints where required.
6. Build accessible, responsive screens with loading, empty and error states.
7. Add unit, component and end-to-end tests for the user journey.
8. Update feature documentation and the README when user-facing behaviour changes.
9. Open a focused pull request and allow CI to run.
10. Review, merge and verify the deployed environment.

## 5. Testing and quality gates

The repository defines scripts including:
- `npm run lint`
- `npm run typecheck`
- `npm test`
- `npm run test:db`
- `npm run test:e2e`
- `npm run build`
- `npm run verify:prod`

The CI workflow should run the applicable checks on pull requests. Database tests apply migrations to an isolated Postgres-compatible test environment and exercise security/business rules. End-to-end tests validate important journeys and responsive behaviour.

A successful local build alone is not sufficient evidence of production readiness. Record CI results, migration status, deployment status and any manual checks in the QA/release documentation.

## 6. Deployment and configuration

- Client hosting: Vercel.
- Database, authentication and storage: Supabase.
- Server functions: Vercel `api/` routes.
- Configure environment variables in the hosting provider rather than committing secrets.
- Keep Production and Preview configuration distinct.
- Apply migrations in filename order and verify the target Supabase project.
- Protect scheduled endpoints with a strong cron secret.
- Configure provider webhook secrets and callback URLs only after provider-side setup.
- Redeploy after changing production environment variables.

See [ENVIRONMENT.md](ENVIRONMENT.md), [RELEASE.md](RELEASE.md) and [LAUNCH.md](LAUNCH.md).

## 7. Security implementation

- Enforce the business boundary with RLS and business-scoped relationships.
- Keep role changes and user invitations server-side.
- Never expose service-role or provider credentials in client code.
- Restrict integration secrets and OAuth state from all normal user roles.
- Verify webhook signatures or provider-specific request credentials.
- Check communication consent before sending messages.
- Use audit records for security-sensitive and business-critical changes.
- Test that clients cannot access internal ticket notes or other customers' records.

## 8. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| A frontend-only permission check is bypassed | Enforce access in Postgres RLS and server-side authorization |
| A migration is missing in production | Ordered migration review and production verification |
| Third-party provider credentials leak | Server-only secrets and restricted secret storage |
| Duplicate or repeated message dispatch | Idempotency keys, queue claiming and retry policy |
| Financial totals differ between screens and database | Treat database-calculated values as authoritative and test calculations |
| Scope expands during delivery | Separate current release requirements from future enhancements |
| Hosting limits affect scheduled jobs or growth | Monitor deployment constraints and plan infrastructure upgrades based on actual load |

## 9. Current project handover checklist

- [ ] Confirm the deployed commit matches the intended `main` revision.
- [ ] Run the repository's full CI workflow and review any warnings/failures.
- [ ] Confirm production migrations are all applied.
- [ ] Run `npm run verify:prod` against the live environment.
- [ ] Verify administrator, manager, staff and client access with test accounts.
- [ ] Verify account-access requests are approved by an administrator before access is granted.
- [ ] Verify connected providers using test credentials/accounts.
- [ ] Review environment variables and rotate any credential that may have been exposed.
- [ ] Review QA report and record any unresolved defects.
- [ ] Confirm backup, recovery, monitoring and support ownership with the client.

## 10. Future implementation direction

A subsequent release may introduce AI-assisted workflows. Before implementing AI, document the business processes, permissions, source data, human approval points, audit requirements and error-handling strategy. AI should assist authorised users rather than bypass existing business rules or independently change financial/customer records.
