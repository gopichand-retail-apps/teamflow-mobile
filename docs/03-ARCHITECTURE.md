# TeamFlow architecture

1. [Scope and ownership](#1-scope-and-ownership)
2. [Components and flow](#2-components-and-flow)
3. [Platform and operations](#3-platform-and-operations)
4. [Verification and extension](#4-verification-and-extension)

## 1. Scope and ownership

TeamFlow owns workforce memberships and delegations for its standalone synthetic business. The Retail Apps master brief assigns sales, inventory, commerce and fulfillment to their existing owners. Read-only checks against the supplied RetailFlow and FulfillOps OpenAPI files and the StockSync initial migration found sales/inventory/fulfillment contracts and inventory location roles. The CommerceHub source check did not locate a workforce directory API. The CommerceHub directory in the V3 handoff remains a proposed integration.

| Entity | Authority | Contract | Integration status |
| --- | --- | --- | --- |
| Credentials, sessions, location grants | TeamFlow standalone identity | `/v1/auth/*`, `/v1/me`, `/v1/roster` | Local |
| Workforce assignment and history | TeamFlow schedule | `/v1/shifts` and revision commands | Local |
| Time entries and observations | TeamFlow timeclock | `/v1/clock`, `/v1/time-entries/*`, `/v1/observations` | Local |
| Weekly timesheets, corrections and export | TeamFlow timesheets | `/v1/timesheets/*` | Local |
| Connected business and membership directory | Proposed CommerceHub owner | Issuer/subject and versioned ID mapping to be agreed | Separate authorization, identity mapping and integration tests pending |
| Retail sale, inventory and fulfillment data | RetailFlow, StockSync and FulfillOps | Existing app-specific contracts | Independent of TF-01 |

## 2. Components and flow

```mermaid
flowchart LR
  User[Administrator, supervisor or staff] --> Mobile[Expo native app]
  Mobile --> Transport[Loopback HTTP API]
  Mobile --> Secure[OS-backed session storage]
  Transport --> Identity[Identity and directory]
  Transport --> Schedule[Schedule]
  Identity --> PG[(Dedicated PostgreSQL)]
  Schedule --> PG
```

| Module | Responsibilities and owned inputs | Source |
| --- | --- | --- |
| Mobile shell | Typed routes, lifecycle, theme and safe areas | [App](../src/App.tsx), [session](../src/data/session.tsx) |
| Mobile features | Native setup, roster, Today, agenda, shift editor and detail | [Features](../src/features/) |
| Transport | JSON and header bounds, stable error and request correlation, route validation | [HTTP](../server/http.ts), [routes](../server/routes.ts) |
| Identity + directory | Credentials, scoped admission and roster, bootstrap, one-time codes | [Identity](../server/identity.ts), [directory](../server/directory.ts) |
| Schedule + command receipts | Shift state machine, deduplication, audit and read projections | [Schedule](../server/schedule.ts), [commands](../server/commands.ts) |
| Timeclock | Scoped entry writes, offline receipts and review decisions | [Commands](../server/timeclock.ts), [observation review](../server/clock-observations.ts), [device outbox](../src/data/clock-outbox.ts) |
| Tasks | Location-scoped assignments, versioned transitions and offline completion reconciliation | [Task service](../server/tasks.ts), [native task screens](../src/features/tasks/list.tsx) |
| Domain contract | Strict shared request and response schemas and DST rules | [Contracts](../src/domain/contracts.ts), [time rules](../src/domain/time.ts) |

```mermaid
sequenceDiagram
  actor Supervisor
  participant Native as Shift detail
  participant API as POST publish
  participant PG as PostgreSQL
  Supervisor->>Native: Confirm publish
  Native->>API: Shift ID, expected revision, operation ID
  API->>PG: Check session, location, revision and overlap
  alt Allowed
    PG->>PG: Commit revision, visible pointer, audit and receipt
    API-->>Native: Confirmed publication
  else Conflict
    PG-->>API: Roll back changes
    API-->>Native: SHIFT_OVERLAP or STALE_REVISION
  end
```

## 3. Platform and operations

A local Expo development client uses React Navigation native stack and TanStack Query. SecureStore holds a single device-only session token. A protected workspace cache exists in memory for the active session. Foreground verifies membership before showing protected content again. Hermes runs the bundle and Metro serves it for development. Fabric renders native views, TurboModules expose native modules, and JSI connects the JavaScript and native runtimes. [Device policy](DEVICE-COMPATIBILITY.md) · [Security](05-SECURITY-AND-PERMISSIONS.md)

The local API port is 5751, Metro is 5752 and PostgreSQL is 5753. The API uses a separate login role from schema migration. Health checks verify the migration version and the shutdown hooks close the HTTP listener and pool. The local owner handles service health and database setup. [Operations](07-MOBILE-BUILD-AND-RELEASE.md) · [Cost](INFRASTRUCTURE-AND-COST.md)

### Pending task creation and staff handover

The supervisor task editor restores one outstanding create intent per business and supervisor before opening the form. The device stores the normalized task input, including the location and assignee, with its operation UUID in encrypted SQLite before submission. A retry sends the saved input with the original UUID. The API checks the current supervisor and location before returning the existing PostgreSQL receipt. Even after a successful response, the device keeps the confirmed task ID encrypted until the supervisor selects **View created task**. This covers app termination between confirmation and navigation. A subsequent submission deliberately receives a fresh UUID, including when the task fields are identical.

A changed or expired receipt blocks automatic creation. The editor shows the conflict and asks the supervisor to review existing work before clearing the saved request. Session expiry keeps the request for the originating supervisor. A location denial keeps the request available for later retry or explicit clearing after the supervisor acknowledges that the task may already exist. A refused assignee is identified separately from a location denial so the supervisor can clear that unsuccessful intent and choose an available assignee.

Staff can see clock and task completion counts and the count requiring attention in **Account**. The account links open **Today** for punches and **Tasks** for completions. Sign-out removes the session credential and protected in-memory views. It preserves both encrypted outboxes, including rejected rows, for the originating staff member on this device. The owner of each row can retry delivery or explicitly discard a rejected row in its corresponding screen. A session expiry also preserves both outboxes. A cancelled sign-out performs no cleanup. Failed credential deletion leaves the mounted app locked until it can retry. The operating owner still needs to approve retention and shared-device handling for actual employee records.

### Timesheet history

Updated clients read 30 weeks at a time from GET /v1/timesheets/page and 20 corrections at a time from GET /v1/timesheets/{id}/corrections. Weeks sort by start date descending and ID ascending. Correction history sorts by original revision descending and ID ascending so reviewing a correction cannot move it across a page boundary. Each opaque continuation binds the sort position to business, member, role, current location grants and the relevant list. The PostgreSQL application role rechecks scope on every page. The admin sees the latest approved revision and retains the existing export path. Its correction-history request is denied.

The mobile list keeps its current rows and cursor after a transient continuation failure. A scope rejection hides the affected list and lets the reviewer refresh from the beginning. Newly inserted weeks ahead of the cursor appear after refresh. The original array response and inline correction preview remain available to older builds. Migration 007 adds two indexes without changing records or permissions. Local rollout applies the migration first, starts the updated API and checks health, then updates the mobile bundle. Restore the pre-migration schema before running the previous API's strict v6 health check.

## 4. Verification and extension

### V7 release boundary

Expo generates Android with an explicit `rehearsal`, `staging` or `production` profile. The mobile bundle has one public HTTPS origin and no database or signing credentials. Android disables cleartext traffic, HTTP redirects and device backup or transfer of application records. The rehearsal package adds only the local test CA for its configured host. Local IT keeps its existing ID, endpoint, storage key and encryption namespace.

The native release binds the session credential to the profile and origin. Clock observations, task completions and task-create intents add the authenticated business and member IDs to that environment scope. The encrypted payload format remains compatible across same-profile upgrades. Each request enters one PostgreSQL transaction on one checked-out connection. Session identification rechecks validity and locks membership before setting transaction-local policy state. Statement, lock and idle transaction timeouts in the release API apply to the transaction. Migration and bootstrap use a separate credential and release setup defaults to closed.

| Capability | Acceptance and evidence |
| --- | --- |
| Release transport and storage | HTTPS origin matches the native build. A restricted PostgreSQL role uses verified TLS. Scope clears after commit and rollback and simultaneous staff connections cannot read each other's assignments. [Release evidence](RELEASE-EVIDENCE.md) |
| Time, review and replay | Existing capture instants, actor separation, audit, receipt IDs and CSV durations survive schema and app upgrades. [API contracts](04-DATA-AND-API-CONTRACTS.md) |
| Deployment and distribution | The Node HTTPS listener and dedicated PostgreSQL database are the local release implementation. Qualify hosting, provider quotas, service recovery and physical devices before field use. [Infrastructure](INFRASTRUCTURE-AND-COST.md) · [Android release](07-MOBILE-BUILD-AND-RELEASE.md) |

[TF-01 acceptance](06-TEST-AND-ACCEPTANCE.md) records the observable checks and [data contracts](04-DATA-AND-API-CONTRACTS.md) explain transaction boundaries. [ADR 001](adr/001-local-schedule.md) explains the storage decision. A future connected mode needs a single writer, owner-reviewed issuer/subject mapping, tenant-scoped export, reconciliation and a controlled cutover. TF-02 clock routes use the shared transaction and idempotency primitives. [Timeclock contract](04-DATA-AND-API-CONTRACTS.md#timeclock). TF-03 stores frozen weeks, immutable reviews and bounded corrections. [Timesheet contract](04-DATA-AND-API-CONTRACTS.md#timesheets)
