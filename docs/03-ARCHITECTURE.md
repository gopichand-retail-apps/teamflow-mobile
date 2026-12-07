# TeamFlow architecture

1. [Scope and ownership](#1-scope-and-ownership)
2. [Components and flow](#2-components-and-flow)
3. [Platform and operations](#3-platform-and-operations)
4. [Routes, screens and dialogs by role](#4-routes-screens-and-dialogs-by-role)
5. [Use-case matrix](#5-use-case-matrix)
6. [Identity and federation](#6-identity-and-federation)
7. [Walkthrough: one offline punch to an approved CSV](#7-walkthrough-one-offline-punch-to-an-approved-csv)
8. [Verification and extension](#8-verification-and-extension)
9. [Extension exercise](#9-extension-exercise)

## 1. Scope and ownership

TeamFlow owns workforce memberships and delegations for its standalone synthetic business. The Retail Apps master brief assigns sales, inventory, commerce and fulfillment to their existing owners. Read-only checks against the supplied RetailFlow and FulfillOps OpenAPI files and the StockSync initial migration found sales/inventory/fulfillment contracts and inventory location roles. The CommerceHub source check did not locate a workforce directory API. The CommerceHub directory in the V3 handoff remains a proposed integration.

| Entity | Authority | Contract | Integration status |
| --- | --- | --- | --- |
| Credentials, sessions, location grants | TeamFlow identity (password mode) or the Supabase Auth issuer plus TeamFlow's explicit link (connected mode) | `/v1/auth/*`, `/v1/me`, `/v1/roster`, `/v1/admin/identities` | Local. Connected mode is built and tested against a synthetic issuer only. |
| Workforce assignment and history | TeamFlow schedule | `/v1/shifts` and revision commands | Local |
| Time entries and observations | TeamFlow timeclock | `/v1/clock`, `/v1/time-entries/*`, `/v1/observations` | Local |
| Weekly timesheets, corrections and export | TeamFlow timesheets | `/v1/timesheets/*` | Local |
| Connected business and membership directory | Proposed CommerceHub owner | Issuer/subject and versioned ID mapping to be agreed | Proposed upstream only. No CommerceHub code was read for a callable API, changed or contacted. |
| Retail sale, inventory and fulfillment data | RetailFlow, StockSync and FulfillOps | Existing app-specific contracts | Independent of TF-01 |

## 2. Components and flow

```mermaid
flowchart LR
  User[Administrator, supervisor or staff] --> Mobile[Expo native app]
  Mobile --> Secure[OS-backed session storage]
  Mobile --> Outbox[(Encrypted SQLite outbox)]
  Mobile --> Transport[HTTPS API, loopback in development]
  Mobile -. connected mode, PKCE in system browser .-> Issuer[Supabase Auth issuer]
  Transport --> Verify[Token verifier]
  Verify -. JWKS .-> Issuer
  Transport --> Identity[Identity and directory]
  Transport --> Work[Schedule, timeclock, timesheets, tasks]
  Identity --> PG[(Dedicated PostgreSQL)]
  Work --> PG
```

The dotted edges exist only in connected mode. The API never calls the issuer to authorize a request after it has cached the public keys, and the mobile app never receives a database address or a service key.

| Module | Responsibilities and owned inputs | Source |
| --- | --- | --- |
| Mobile shell | Typed routes, session lifecycle, theme and safe areas | [App](../src/App.tsx), [session](../src/data/session.tsx) |
| Mobile features | Setup, roster, Today, agenda, shift editor and detail, clock card, clock review, tasks, timesheets, account | [Features](../src/features/) |
| Device outbox | Encrypted per-member queues for punches, task completions and task-create intents, with the 50-record bound counted per member | [Clock outbox](../src/data/clock-outbox.ts), [clock sync](../src/data/clock-sync.ts), [task sync](../src/data/task-sync.ts), [task create](../src/data/task-create.ts) |
| Connected sign-in client | PKCE start, callback parsing, token storage, refresh, logout and provider buttons from build configuration | [Auth](../src/data/connected-auth.ts), [flow](../src/data/connected-flow.ts), [screen](../src/features/connected-sign-in.tsx) |
| Transport | JSON and header bounds, stable error and request correlation, route validation, health | [HTTP](../server/http.ts), [routes](../server/routes.ts) |
| Token verifier | Signature, issuer, audience, expiry and role checks, key-set cache, (issuer, subject) result and nothing else | [Federation](../server/federation.ts) |
| Identity + directory | Credentials, one-time codes, links, pre-enrollment, roster projection, revocation | [Identity](../server/identity.ts), [directory](../server/directory.ts) |
| Schedule + command receipts | Shift state machine, deduplication, audit and read projections | [Schedule](../server/schedule.ts), [commands](../server/commands.ts) |
| Timeclock | Scoped entry writes, offline receipts and reconciliation | [Timeclock](../server/timeclock.ts), [observations](../server/clock-observations.ts), [clock store](../server/clock-store.ts) |
| Timesheets | Frozen weekly revisions, review, corrections, paging, CSV | [Timesheets](../server/timesheets.ts), [store](../server/timesheet-store.ts), [pages](../server/timesheet-pages.ts), [corrections](../server/timesheet-corrections.ts), [export](../server/timesheet-export.ts) |
| Tasks | Location-scoped assignments, versioned transitions and offline completion reconciliation | [Task service](../server/tasks.ts), [store](../server/task-store.ts), [native task screens](../src/features/tasks/list.tsx) |
| Domain contract | Strict shared request and response schemas and DST rules | [Contracts](../src/domain/contracts.ts), [time rules](../src/domain/time.ts), [timesheets](../src/domain/timesheets.ts), [federation](../src/domain/federation.ts) |
| Release gate | Verifies a release database (TLS, runtime role, row security, scope reset, pooling hazards) | [Database check](../server/database-check.ts), [CLI](../tools/check-database.ts) |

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

The outbox bound of 50 records applies to each member separately and counts that member's clock, task completion and task-creation records together. A full queue limits only its owner, because the next member who signs in on the same phone cannot see or clear it and must still be able to record time. At capacity the app stores nothing more for that member and shows "Device storage for pending records is full. Sync or clear rejected records." The member resumes by reconnecting and tapping **Sync time records**, since delivered records leave the queue, or by clearing a rejected record in its screen. Room returns as soon as rows leave. [Device-outbox test](../tests/device-outbox.test.ts)

### Timesheet history

Updated clients read 30 weeks at a time from GET /v1/timesheets/page and 20 corrections at a time from GET /v1/timesheets/{id}/corrections. Weeks sort by start date descending and ID ascending. Correction history sorts by original revision descending and ID ascending so reviewing a correction cannot move it across a page boundary. Each opaque continuation binds the sort position to business, member, role, current location grants and the relevant list. The PostgreSQL application role rechecks scope on every page. The admin sees the latest approved revision and retains the existing export path. Its correction-history request is denied.

The weeks list accepts one optional `state` (`submitted`, `returned` or `approved`). The cursor is also bound to that filter, so a cursor issued for one filter is refused for another, and any other or repeated parameter is refused. The mobile list offers **All**, **Submitted**, **Returned** and **Approved** to staff and supervisors, and **All** and **Approved** to the administrator, who only ever reads approved revisions. Filtering reads only. An approved week, its revisions, its review row, its audit trail and its export bytes are identical before and after a filtered read. [Review-filter test](../tests/review-filter.test.ts)

The mobile list keeps its current rows and cursor after a transient continuation failure. A scope rejection hides the affected list and lets the reviewer refresh from the beginning. Newly inserted weeks ahead of the cursor appear after refresh. The original array response and inline correction preview remain available to older builds. Migration 007 adds two indexes without changing records or permissions. Local rollout applies the migration first, starts the updated API and checks health, then updates the mobile bundle. Restore the pre-migration schema before running the previous API's strict v6 health check.

## 4. Routes, screens and dialogs by role

The native stack has no tab bar. The first screen depends on role, and every other screen is reached by a button. Source: [App.tsx](../src/App.tsx).

```mermaid
flowchart TB
  SignIn[SignIn] --> Role{Role}
  Role -- admin --> Setup
  Role -- supervisor --> Schedule
  Role -- staff --> Today
  Setup --> Timesheets
  Setup --> Account
  Today <--> Schedule
  Today --> Tasks
  Schedule --> Tasks
  Today --> Timesheets
  Schedule --> Timesheets
  Today --> Account
  Schedule --> Account
  Schedule --> Shift
  Today --> Shift
  Schedule -- supervisor --> EditShift
  Schedule -- supervisor --> ClockReview
  Shift -- supervisor --> EditShift
  Tasks --> Task
  Tasks -- supervisor --> TaskEditor
  Task -- supervisor --> TaskEditor
  Timesheets --> Timesheet
  Account --> Today
  Account --> Tasks
```

| Route | Screen | Roles that can open it | What the person does there |
| --- | --- | --- | --- |
| SignIn | [auth.tsx](../src/features/auth.tsx), [connected-sign-in.tsx](../src/features/connected-sign-in.tsx) | Signed out | Password sign-in, enrollment by code or first-administrator setup. In connected mode, one button per configured provider and, after a first sign-in with no link, a link-code or setup-code form. |
| Setup | [setup.tsx](../src/features/setup.tsx) | Administrator (first screen) | Add locations. Create enrollment codes (password mode) or add people by provider user ID and create link codes (connected mode). Grant location access. Revoke a membership. Refresh. |
| Today | [schedule.tsx](../src/features/schedule.tsx) | Staff (first screen), supervisor | Greeting, next shift, locations. Staff also get the clock card and their next task. |
| Schedule | [schedule.tsx](../src/features/schedule.tsx) | Staff, supervisor (first screen) | Week list of shifts with previous and next week. Supervisors also get **New shift** and **Clock review**. |
| Shift | [shift.tsx](../src/features/shift.tsx) | Staff, supervisor | Read a shift. Supervisors edit, publish or cancel. |
| EditShift | [shift-editor.tsx](../src/features/shift-editor.tsx) | Supervisor | Create or change a draft shift with an overnight and DST-aware preview. |
| ClockReview | [clock/review.tsx](../src/features/clock/review.tsx) | Supervisor | Work through unresolved offline punches: **Accept both punches**, **Exclude both punches** or **Exclude this punch**, each with a reason. |
| Tasks | [tasks/list.tsx](../src/features/tasks/list.tsx) | Staff, supervisor | Tasks grouped by day. Staff sync saved completions. Supervisors see **New task** and the completion-review list. |
| Task | [tasks/detail.tsx](../src/features/tasks/detail.tsx) | Staff, supervisor | Staff **Start task**, add a completion note and **Complete task**. Supervisors **Edit task**, **Reassign task**, **Cancel task** or **Reopen task** with a reason. |
| TaskEditor | [tasks/editor.tsx](../src/features/tasks/editor.tsx) | Supervisor | Create, edit or reassign. Restores an unconfirmed create before opening the form. |
| Timesheets | [timesheets/list.tsx](../src/features/timesheets/list.tsx) | Staff, supervisor, administrator | Staff pick a location and week and **Submit week**. Everyone gets the state filter and a paged list with **View timesheet**. |
| Timesheet | [timesheets/detail.tsx](../src/features/timesheets/detail.tsx), [correction.tsx](../src/features/timesheets/correction.tsx) | Staff, supervisor, administrator | Read a revision. Supervisors **Approve timesheet** or **Return for changes**, and decide corrections. Staff **Resubmit week** a returned week. Staff and supervisors **Propose a correction** when the week is not awaiting review. Administrators **Prepare approved CSV**. |
| Account | [account.tsx](../src/features/account.tsx) | Everyone | Name, business, role. Staff see saved-work counts and links to resolve them. **Sign out**. |

Dialogs (all are native alerts):

| Dialog | Source | Trigger | Choices |
| --- | --- | --- | --- |
| Clock in / Clock out | [clock-card.tsx](../src/features/clock/clock-card.tsx) | **Clock in** or **Clock out**. The body differs when the punch will be saved for review because the device is offline. | Dismiss, Confirm |
| Discard clock record | [clock-card.tsx](../src/features/clock/clock-card.tsx) | A rejected punch in the queue | Dismiss, discard |
| Clock review confirmation | [review.tsx](../src/features/clock/review.tsx) | Accept or exclude a punch or pair | Dismiss, confirm |
| Publish shift / Cancel shift | [shift.tsx](../src/features/shift.tsx) | Shift detail | Dismiss, publish (or cancel, destructive) |
| Clear saved request | [create-recovery.tsx](../src/features/tasks/create-recovery.tsx) | A saved task creation the supervisor wants to drop. The body warns when the task may already exist. | Dismiss, clear |
| Clear this rejected completion | [tasks/list.tsx](../src/features/tasks/list.tsx) | A rejected task completion | Dismiss, clear |
| Revoke this membership? | [setup.tsx](../src/features/setup.tsx) | Administrator, **Revoke account** | Dismiss, revoke |
| Sign out of TeamFlow? | [account.tsx](../src/features/account.tsx) | **Sign out** or **Sign out on this device**. For staff the body states how many saved records stay on this phone for them. | Dismiss, sign out |
| Locked sign-out | [App.tsx](../src/App.tsx) | The stored session could not be restored or deleted | Dismiss, sign out on this device |

API authority per role (the server enforces these, not the screens):

| Action | Staff | Supervisor | Administrator |
| --- | :---: | :---: | :---: |
| Read own published shifts, clock, tasks | yes | yes, for granted locations | no (shifts and tasks are forbidden to administrators) |
| Create, publish, cancel shifts | no | granted locations | no |
| Clock in or out, deliver offline punches | yes | no | no |
| Accept or exclude an offline punch or pair | no | yes, never for their own punches | no |
| Submit a week | yes, own time | no | no |
| Approve or return a week | no | yes, never their own | no |
| Propose a correction | yes, when the week is not awaiting review | yes, same rule | forbidden |
| Read corrections and decide them | read for own weeks | decide, only when neither the employee nor the proposer | forbidden |
| Prepare the approved CSV | no | no | yes, approved revisions only |
| Create tasks, reassign, review completions | complete only | yes | no |
| Add locations, people, codes, grants; revoke | no | no | yes. The administrator cannot revoke their own account. |

## 5. Use-case matrix

| # | Use case | Actor | Entry point | Key rule | Proof |
| --- | --- | --- | --- | --- | --- |
| U1 | First administrator creates the business | Operator | `npm.cmd run bootstrap`, then SignIn | A setup code lasts 15 minutes and works once. Connected mode also needs a verified token. | [Contracts](04-DATA-AND-API-CONTRACTS.md), first-run sequence in the [README](../README.md#tested-first-run-command-sequence) |
| U2 | Enroll or link a person | Administrator | Setup | Codes are one-time. Pre-enrollment and linking are explicit. Email and domain never grant access. | [federation-access test](../tests/federation-access.test.ts) |
| U3 | Set role and location | Administrator | Setup | Role is per business. Location access is a separate grant. Revoking a membership removes its sessions. | [workforce test](../tests/workforce.test.ts) |
| U4 | Publish a shift | Supervisor | EditShift, Shift | Overlap and stale revisions are refused. Publication is atomic with audit and receipt. | [workforce test](../tests/workforce.test.ts) |
| U5 | See today's shift | Staff | Today | Only the member's own published, non-cancelled shifts. Location-local DST rules. | [next-shift test](../tests/next-shift.test.ts) |
| U6 | Clock in and out online | Staff | Today, clock card | Server time decides. One open entry per member. A scheduled punch needs a published shift. | [timeclock tests](../tests/) |
| U7 | Punch while offline | Staff | Today, clock card | Saved encrypted with its capture time and a key. Delivered later without adding hours twice. | [device-outbox test](../tests/device-outbox.test.ts) |
| U8 | Reconcile offline punches | Supervisor | ClockReview | Acceptance needs a reason, a granted location and a person other than the employee. | [offline-export test](../tests/offline-export.test.ts) |
| U9 | Create a task, recover from a lost reply | Supervisor | TaskEditor | Same key returns the same task. A new submission is a new task. | [task-create-recovery test](../tests/task-create-recovery.test.ts) |
| U10 | Assign, complete and review a task | Supervisor, staff | Task | Revisions and reports are append-only. A reassigned completion is kept for review. | [tasks tests](../tests/) |
| U11 | Submit a week | Staff | Timesheets | Pending observations and open entries block submission. The week is frozen as revision 1. | [timesheet tests](../tests/) |
| U12 | Approve, return or correct | Supervisor | Timesheet | A different person than the employee decides. Decisions are append-only. | [offline-export test](../tests/offline-export.test.ts) |
| U13 | Find submitted weeks quickly | Supervisor | Timesheets filter | The filter reads only and never changes an approved week. | [review-filter test](../tests/review-filter.test.ts) |
| U14 | Page long history | Supervisor | Timesheets, Timesheet | Cursor bound to scope and filter. | [review-pagination test](../tests/review-pagination.test.ts) |
| U15 | Export the approved week | Administrator | Timesheet | Only an approved revision exports. CSV elapsed time equals the approved total. | [offline-export test](../tests/offline-export.test.ts) |
| U16 | Sign out with queued work | Staff | Account | The queue stays encrypted for that member. The next member sees and submits none of it. | [device-outbox test](../tests/device-outbox.test.ts) |
| U17 | Lose access | Any | Any request | The next read, approval or replay returns 401. Protected views are cleared. | [offline-export test](../tests/offline-export.test.ts), [federation-access test](../tests/federation-access.test.ts) |
| U18 | Sign in with a provider | Any provisioned member | SignIn | The API checks the issuer, then the link, then current grants. | [connected-signin test](../tests/connected-signin.test.ts) |

## 6. Identity and federation

Two modes share one authorization path. In both, the API resolves the membership inside the request's transaction, locks it, sets transaction-local scope and applies the same location grants and row policies.

```mermaid
sequenceDiagram
  actor Person
  participant App as TeamFlow app
  participant Browser as System browser
  participant Issuer as Supabase Auth issuer
  participant API as TeamFlow API
  participant PG as PostgreSQL
  Person->>App: Choose a configured provider
  App->>Browser: Authorize URL with PKCE challenge and app callback
  Browser->>Issuer: Provider login
  Issuer-->>App: Callback with one-time code
  App->>Issuer: Code and verifier for tokens
  Issuer-->>App: Access and refresh tokens
  App->>API: Any request with the access token
  API->>API: Verify signature, issuer, audience, expiry, role
  API->>PG: Resolve (issuer, subject) to a membership
  alt Linked and active
    PG-->>API: Membership and current grants
    API-->>App: Result for that member only
  else Valid token, no link
    API-->>App: 403 NOT_PROVISIONED
  else Revoked
    API-->>App: 401, app clears protected views
  end
```

The shared agreement: one issuer subject is mapped to member M with a grant at store A and none at store B. M reads store A and is refused store B. When store A is revoked, the next privileged operation, including a replay of an earlier receipt, fails. This is asserted in [connected-signin](../tests/connected-signin.test.ts) and [federation-access](../tests/federation-access.test.ts). [Contract](04-DATA-AND-API-CONTRACTS.md#connected-sign-in) · [Security](05-SECURITY-AND-PERMISSIONS.md)

The roster projection returned to an authorized supervisor holds a member's display name, handle, role and granted locations. It holds no timesheets, pay, task contents, credentials or inferred permissions. [Roster test](../tests/roster-projection.test.ts)

## 7. Walkthrough: one offline punch to an approved CSV

This trace follows Priya Raman, a staff member at Lakeside Market, through the week of Monday, November 23, 2026. Names, the store and the times are synthetic. The invariant it shows is proved by [offline-export.test.ts](../tests/offline-export.test.ts), which runs the same arithmetic for the week of October 26, 2026 (it contains the November 1 clock change) and for a March week: **2 accepted online hours plus 3 accepted offline hours become 5 approved hours, and the approved CSV carries exactly those 5 hours.** Elapsed time is measured in milliseconds on stored instants, never as a wall-clock difference.

| What the week holds | Time on Tuesday, November 24 (America/Chicago) | Elapsed | How it became payable |
| --- | --- | --- | --- |
| Online punches | 9:00 AM to 11:00 AM | 2 h = 7,200,000 ms | Priya was connected. The API recorded both punches with the PostgreSQL clock. |
| Offline punches | 1:00 PM to 4:00 PM | 3 h = 10,800,000 ms | Her phone captured them with no connection. Daniel Okafor, a different person, accepted the pair. |
| Approved revision 1 | The two lines above | 5 h = 18,000,000 ms | Frozen at submission and approved by Daniel, who is not the employee. |

1. **Setup and enrollment.** The operator runs `npm.cmd run bootstrap` and the first administrator enters the code on SignIn. The administrator adds a location (name and IANA zone) and creates enrollment codes in Setup. In connected mode they add the person by provider user ID instead. [Identity](../server/identity.ts), [directory](../server/directory.ts)
2. **Role, location and staff reference.** The supervisor and the staff member each hold one role and a grant at the location. A grant is the only thing that lets a supervisor see that location's people. Enrollment gives each person a staff reference, the random UUID that is their membership `id`. Every later record carries it: the shift, the punches, the timesheet and the identity link. When Daniel reads `/v1/roster` he receives Priya as exactly six fields and no others, and Priya receives 403 for the same request:

   ```json
   { "id": "<staff reference>", "handle": "priya-raman", "name": "Priya Raman", "role": "staff", "locationId": "<Lakeside Market id>", "revoked": false }
   ```

   The roster holds no hours, pay, tasks, credentials or issuer identity, so payroll and timesheet contents never leave TeamFlow. [Roster projection](04-DATA-AND-API-CONTRACTS.md#staff-reference-and-roster-projection)
3. **Shift and Today.** The supervisor saves and publishes a shift. The staff member's **Today** reads `/v1/shifts/next` and shows it under **Current or next shift**. [Schedule](../server/schedule.ts)
4. **Online clock-in and clock-out.** Priya taps **Clock in**, confirms the dialog and the server records the PostgreSQL clock as the effective time. Clock-out closes the same entry. This is the 2 online hours, 7,200,000 ms. [Timeclock](../server/timeclock.ts)
5. **The connection drops.** At the next punch the clock card reports that the connection is unavailable. Priya confirms the offline wording. The device seals the capture with AES-256-GCM, using a key held in SecureStore under a scope derived from the environment, business and member. The operation key and scope are bound into the sealed data, so a row cannot be moved to another member or another operation. The row waits in SQLite as **Awaiting sync**. Nothing is payable yet. This is the 3 offline hours, 10,800,000 ms. [Clock outbox](../src/data/clock-outbox.ts)
6. **Delivery.** Back online, **Sync time records** (or a foreground sync) posts each stored punch to `POST /v1/observations` with its original key. The server takes the employee from the signed-in session, never from the request. It keeps the device capture time and its own receipt time, stores the punch once per (business, employee, operation key), keeps one receipt per (business, member, operation key) and puts the pair in the supervisor's worklist. A second delivery with the same key returns the same receipt and changes nothing. [Observations](../server/clock-observations.ts)
7. **Reconciliation, the accepted time.** In **Clock review** a supervisor other than the employee chooses **Accept both punches** with a reason. The server turns the pair into one interval of 3 hours between the captured instants, links it to the observations and returns a receipt. Accepting a pair that overlaps existing time is refused with `OBSERVATION_OVERLAP`. [Reconcile route](../server/clock-routes.ts)
8. **Submission.** Priya picks the location and week in **Timesheets** and taps **Submit week**. Open entries and unresolved observations block this. The server freezes revision 1 with two lines, 2 hours and 3 hours, total 5 hours, 18,000,000 ms. [Timesheets](../server/timesheets.ts), [store](../server/timesheet-store.ts)
9. **Review.** A supervisor with a grant at that location opens the week in **Timesheets** (the **Submitted** filter finds it) and taps **Approve timesheet** with a reason. The database records the reviewer and the employee, and the two must differ. The employee cannot approve their own week even if they also hold the supervisor role. [Review route](../server/timesheet-routes.ts)
10. **Correction path.** To change a line of an approved or returned week, the staff member or a supervisor opens it and taps **Propose a correction** with a reason. The new times must stay inside the original recorded interval (`CORRECTION_BOUNDS`). A supervisor who is neither the employee nor the proposer decides it. Acceptance writes the next revision from the decided times, which then needs its own approval, and leaves revision 1 intact. [Corrections](../server/timesheet-corrections.ts)
11. **History and paging.** Revision 1 stays readable with **Previous revision**. Long lists page 30 weeks and 20 corrections at a time and the state filter narrows them without changing any record.
12. **Approved CSV.** The administrator, Naomi Whitfield, opens the approved week and taps **Prepare approved CSV**. The file is named for the frozen revision, `teamflow-2026-11-23-r1.csv`, and its last column is elapsed milliseconds: 7,200,000 and 10,800,000, which add up to the approved total, 18,000,000 ms. Each row names the employee by display name, location and times. The file carries no handle, staff reference, credential, issuer identity or task content. The export is audited. [Export](../server/timesheet-export.ts)
13. **Late replays.** Replaying the delayed punches after acceptance, approval and export, with the same key or a fresh key, leaves the ledger counts, the approved total, the revision and the CSV bytes unchanged. A fresh-key duplicate surfaces for review and is refused as an overlap if someone tries to accept it. See question 2 below.
14. **Sign-out with work waiting.** If the staff member signs out while punches are queued, **Account** states how many records stay. A second member who signs in on the same phone sees none of them and cannot submit them. The first member sees them again after signing in. See question 3 below. [Device-outbox test](../tests/device-outbox.test.ts)
15. **Lost access.** If the supervisor is revoked, their next read, approval and replay of an earlier approval all return 401 and create no decision.

### Three questions the trace answers

| Question | Answer | Where it is asserted |
| --- | --- | --- |
| How do 2 accepted online hours and 3 accepted offline hours become 5 approved hours? | Only closed intervals can be payable. The online entry is 7,200,000 ms. The offline pair becomes a 10,800,000 ms interval only when a different supervisor accepts it. Submission freezes both lines, and `7,200,000 + 10,800,000 = 18,000,000 ms` is the approved total. The CSV adds the same two elapsed values. An unaccepted, excluded or overlapping punch adds nothing. | [offline-export test](../tests/offline-export.test.ts) compares the total with an independent PostgreSQL calculation on the stored instants. |
| Why can a replay not add time twice? | Same key: the receipt is keyed by (business, member, operation key), so the server returns the stored receipt and writes nothing. New key with the same hours: the duplicate is a new observation, but the database refuses an interval that overlaps existing time for that employee (`employee_time_overlap`, surfaced as `OBSERVATION_OVERLAP`), so accepting it fails and a supervisor can only exclude it. | [offline-export test](../tests/offline-export.test.ts): ledger counts, approved total, revision and CSV bytes are identical after both replays. |
| Why can another employee not submit the previous employee's queue? | On the phone, each member's queue is sealed under a key and scope derived from their own business and member IDs, so the next member's session has a different scope, sees an empty queue and sends nothing of the first member's. On the server, the employee on every punch is the signed-in session member, and receipts and observations are keyed by that member. A second employee who sends the first employee's keys and punches only creates their own rows and cannot read, replace or add to the first employee's. | [device-outbox test](../tests/device-outbox.test.ts) for the phone. [replay-attribution test](../tests/replay-attribution.test.ts) for the server: four observation rows, two per employee, and no payable time. |

```mermaid
sequenceDiagram
  actor Staff
  participant Device as Phone and encrypted outbox
  participant API as TeamFlow API
  participant PG as PostgreSQL
  actor Sup as Supervisor
  actor Admin as Administrator
  Staff->>API: Clock in, clock out (2 h, online)
  API->>PG: Entry with server instants
  Note over Staff,Device: Connection lost
  Staff->>Device: Clock in, clock out (3 h)
  Device->>Device: Seal each capture, store with operation key
  Device->>API: POST /v1/observations (original keys)
  API->>PG: Observations, device time and receipt time
  Sup->>API: Accept both punches, reason
  API->>PG: Interval 3 h, linked observations, receipt
  Staff->>API: Submit week
  API->>PG: Frozen revision 1, lines 2 h and 3 h, total 5 h
  Sup->>API: Approve, reason
  API->>PG: Review row, reviewer differs from employee
  Admin->>API: Prepare approved CSV for revision 1
  API-->>Admin: teamflow-YYYY-MM-DD-r1.csv, elapsed ms sums to 5 h
  Device->>API: Replay delayed punches
  API-->>Device: Original receipts, no new rows
```

A timesheet moves through these states:

```mermaid
stateDiagram-v2
  [*] --> submitted: Staff submit week (revision 1)
  submitted --> approved: Supervisor approves
  submitted --> returned: Supervisor returns
  returned --> submitted: Staff resubmit
  approved --> submitted: New accepted time or correction creates the next revision
```

The final transition does not edit the approved revision. It adds a new revision that the staff member and supervisor see. The administrator keeps reading the approved revision until the new one is approved, and a request to export the superseding revision is refused until then. [Walkthrough test](../tests/offline-export.test.ts)

## 8. Verification and extension

### V7 release boundary

Expo generates Android with an explicit `rehearsal`, `staging` or `production` profile. The mobile bundle has one public HTTPS origin and no database or signing credentials. Android disables cleartext traffic, HTTP redirects and device backup or transfer of application records. The rehearsal package adds only the local test CA for its configured host. Local IT keeps its existing ID, endpoint, storage key and encryption namespace.

The native release binds the session credential to the profile and origin. Clock observations, task completions and task-create intents add the authenticated business and member IDs to that environment scope. The encrypted payload format remains compatible across same-profile upgrades. Each request enters one PostgreSQL transaction on one checked-out connection. Session identification rechecks validity and locks membership before setting transaction-local policy state. Statement, lock and idle transaction timeouts in the release API apply to the transaction. Migration and bootstrap use a separate credential and release setup defaults to closed.

| Capability | Acceptance and evidence |
| --- | --- |
| Release transport and storage | HTTPS origin matches the native build. A restricted PostgreSQL role uses verified TLS. Scope clears after commit and rollback and simultaneous staff connections cannot read each other's assignments. [Release evidence](RELEASE-EVIDENCE.md) |
| Time, review and replay | Existing capture instants, actor separation, audit, receipt IDs and CSV durations survive schema and app upgrades. [API contracts](04-DATA-AND-API-CONTRACTS.md) |
| Connected sign-in | Issuer verification, explicit links, closed enrollment and revocation on read, approval and replay. [Connected contract](04-DATA-AND-API-CONTRACTS.md#connected-sign-in) |
| Database qualification | `tools/check-database.ts` checks version, TLS, runtime role, row security, scope reset, timeouts, advisory locks, `btree_gist`, exclusion constraints, schema version and pooling hazards. It reads only the catalog. [Infrastructure](INFRASTRUCTURE-AND-COST.md#neon-and-supabase-pilot-qualification) |
| Deployment and distribution | The Node HTTPS listener and dedicated PostgreSQL database are the local release implementation. Qualify hosting, provider quotas, service recovery and physical devices before field use. [Infrastructure](INFRASTRUCTURE-AND-COST.md) · [Android release](07-MOBILE-BUILD-AND-RELEASE.md) |

[TF-01 acceptance](06-TEST-AND-ACCEPTANCE.md) records the observable checks and [data contracts](04-DATA-AND-API-CONTRACTS.md) explain transaction boundaries. [ADR 001](adr/001-local-schedule.md) explains the storage decision. A CommerceHub-connected mode still needs a single writer, an owner-reviewed issuer/subject mapping agreed with the CommerceHub owner, tenant-scoped export, reconciliation and a controlled cutover. TF-02 clock routes use the shared transaction and idempotency primitives. [Timeclock contract](04-DATA-AND-API-CONTRACTS.md#timeclock). TF-03 stores frozen weeks, immutable reviews and bounded corrections. [Timesheet contract](04-DATA-AND-API-CONTRACTS.md#timesheets)

## 9. Extension exercise

**Add a "Needs review" count to the Schedule screen for supervisors**, without changing any stored record. It touches every layer once and shows where each rule is enforced.

1. **Contract.** In [timesheets.ts](../src/domain/timesheets.ts) the list already takes a `state`. Decide whether a count needs a new response field or a separate read. Prefer a separate `GET` so older clients keep working.
2. **Server.** Add the read in [timesheet-pages.ts](../server/timesheet-pages.ts). It must use the same scope as the list: business, member, role and current location grants. A supervisor with no grant must see 0, not an error.
3. **Test first, with an oracle.** In a new test file, create weeks in several states across two locations and count them with SQL through the owner connection. Assert the API count equals the SQL count for a supervisor granted one location, then grant the second and assert it changes. Follow [review-filter.test.ts](../tests/review-filter.test.ts).
4. **Invariant.** Assert that reading the count leaves the approved week, its revisions, review row, audit trail and export bytes identical. Copy the before-and-after helper from the same file.
5. **Mutation check.** Temporarily make the count ignore the location grant. The test must fail. Restore the file byte for byte.
6. **Screen.** Show the count beside **Clock review** in [schedule.tsx](../src/features/schedule.tsx) for supervisors only, and add the copy to [teamflow.model.json](../public/teamflow.model.json).
7. **Gates.** Run typecheck, lint, format, content check and `npm.cmd run coverage`. The 90% gates must still pass.

A harder variation is the missed-punch request named in the [README](../README.md#next-retail-improvement). It needs a migration, an owner decision on limits and the same offline-to-export invariant extended to the new interval.
