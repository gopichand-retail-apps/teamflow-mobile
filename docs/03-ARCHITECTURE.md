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

## 4. Verification and extension

[TF-01 acceptance](06-TEST-AND-ACCEPTANCE.md) records the observable checks and [data contracts](04-DATA-AND-API-CONTRACTS.md) explain transaction boundaries. [ADR 001](adr/001-local-schedule.md) explains the storage decision. A future connected mode needs a single writer, owner-reviewed issuer/subject mapping, tenant-scoped export, reconciliation and a controlled cutover. TF-02 clock routes use the shared transaction and idempotency primitives. [Timeclock contract](04-DATA-AND-API-CONTRACTS.md#timeclock). TF-03 stores frozen weeks, immutable reviews and bounded corrections. [Timesheet contract](04-DATA-AND-API-CONTRACTS.md#timesheets)
