# Data and API contracts

Runtime schemas live in [contracts.ts](../src/domain/contracts.ts). HTTP dispatch and method-specific scope checks live in [routes.ts](../server/routes.ts). Request bodies are strict JSON with an 8 KiB maximum. Successful responses are HTTP 200. Errors contain `code`, `message`, `correlationId` and optional `fieldErrors`.

| Method and path | Authority | Input and output |
| --- | --- | --- |
| GET `/healthz` | Local caller | Current schema readiness |
| POST `/v1/auth/bootstrap` | One-time local setup code | Business handle/name, location name/IANA zone and new administrator account → session token |
| POST `/v1/auth/enroll` | One-time enrollment code | Code, display name, handle and password → scoped session token |
| POST `/v1/auth/sign-in` | Local account credentials | Business handle, account handle and password → session token |
| POST `/v1/auth/link` | Verified issuer token (connected mode) | One-time link code the operator issued for a named membership → confirmation. The token's (issuer, subject) is linked to that membership. |
| POST `/v1/auth/logout` | Bearer session or verified issuer token | Empty object → confirmation. A password session is revoked. A connected session is ended at the issuer by the device. |
| GET `/v1/me`, `/v1/roster` | Live session. Roster requires supervisor or admin. | Identity, visible locations or visible staff roster |
| POST `/v1/admin/locations`, `/v1/admin/enrollment-codes` | Admin | Name and IANA zone → ID. Location, staff/supervisor role and fresh code → expiry. |
| POST `/v1/admin/memberships/{id}/locations`, `/revoke` | Admin | Location grant or empty revoke object → confirmation |
| POST `/v1/admin/identities` | Admin, connected mode | Issuer subject, handle, display name, staff/supervisor role and one location → new membership already linked to that subject |
| POST `/v1/admin/memberships/{id}/link-codes` | Admin, connected mode | Fresh code for an unrevoked membership → expiry (15 minutes, single use) |
| GET `/v1/shifts?from&to&cursor`, `/v1/shifts/{id}` | Staff or supervisor | UTC range up to 63 days. Results ordered by start and ID, 30 per page. Detail returns one scoped revision. |
| GET `/v1/shifts/next` | Staff or supervisor | One published shift or JSON `null`. Staff see their own shifts. Supervisors see published shifts at their granted locations. |
| POST `/v1/shifts` | Scoped supervisor | Staff, location, local start/end and optional offsets → draft revision |
| POST `/v1/shifts/{id}/draft`, `/publish`, `/cancel` | Scoped supervisor | Expected current revision. Draft edits also supply revised times. Returns the committed revision. |

Protected commands include a UUID `Idempotency-Key`. A seven-day replay rechecks identity and scope, compares the normalized request fingerprint and returns the same receipt. A mismatched fingerprint returns 409. Expired receipts prevent accidental reuse. The native shift form keeps a retry key for the current interaction. Restart drops that client-side key, so reopen the confirmed schedule before starting a new change. Durable offline write replay belongs to a later slice. Sign-in, enrollment, bootstrap and logout use session or one-time-code semantics. An enrollment response loss can be recovered through sign-in with the newly created account.

```mermaid
erDiagram
  BUSINESS ||--o{ LOCATION : contains
  BUSINESS ||--o{ MEMBERSHIP : enrolls
  MEMBERSHIP ||--o{ LOCATION_GRANT : receives
  LOCATION ||--o{ LOCATION_GRANT : scopes
  MEMBERSHIP ||--o{ SESSION : opens
  LOCATION_GRANT ||--o{ SHIFT : allows
  SHIFT ||--o{ SHIFT_REVISION : preserves
  MEMBERSHIP ||--o{ COMMAND_RECEIPT : owns
  MEMBERSHIP ||--o{ AUDIT_EVENT : creates
```

Local date/time inputs resolve through the location's IANA zone. Nonexistent times fail. Repeated times require an offset. Stored UTC instants represent half-open intervals, with a 36-hour elapsed duration limit. The zone is captured with the shift. Assignee and location are fixed after creation. To move an assignment, cancel it and create another.

The [baseline migration](../migrations/001_workforce.sql) installs tenant-qualified keys and a partial GiST exclusion rule for published intervals. [Migration 002](../migrations/002_schedule_scope.sql) applies schedule row policies. `changeShift` locks the shift and serializes visible changes per employee. `runCommand` stores the receipt in the same transaction. A failed constraint rolls back the revision and audit. A draft update leaves the published pointer unchanged. Cancellation preserves the prior publication and clears its reservation. Staff see published changes in the refreshed agenda and detail. A notification event stream and device reminders remain future work.

Today selects a published shift with an end instant later than the API time and a start before midnight 14 calendar days after the current date at that shift’s store. Earlier starts sort first, including an active overnight shift. Canceled and draft revisions stay out of the query. The agenda keeps its separate pagination and revision history.

The migrator records each version and applies changes transactionally. Back up the dedicated database before migrating records worth retaining. Forward repair is the default when rolling back would destroy schedule history. [Recovery status](07-MOBILE-BUILD-AND-RELEASE.md)

## Connected sign-in

Connected sign-in lets an identity provider prove who is signing in while TeamFlow alone decides what that person may do. The issuer is Supabase Auth for the environment. Migration [008](../migrations/008_identity_links.sql) adds the mapping, and nothing else about the schedule, time, timesheet or task tables changes.

| Mode | How it is selected | What is open |
| --- | --- | --- |
| Password | Local default, or `TEAMFLOW_RELEASE_IDENTITY=password` | `/v1/auth/sign-in`, `/enroll`, `/bootstrap` with TeamFlow passwords. No issuer token is read. |
| Hybrid (local checks) | Local with `TEAMFLOW_FEDERATION_ISSUER` set | Both. Used by the tests so a business can be set up and then connected. |
| Connected only | `TEAMFLOW_RELEASE_IDENTITY=federated` with `TEAMFLOW_FEDERATION_ISSUER` | A verified issuer token only. `/v1/auth/sign-in` and `/enroll` answer 404. `/v1/auth/bootstrap` needs a verified token and the operator's one-time setup code, and stores no password. |

A bearer shaped like a JWT is verified before any database transaction opens. The verifier accepts ES256 and RS256 signatures from the issuer's key set (`/.well-known/jwks.json`, same origin, refreshed every 10 minutes, a stale copy used for up to 24 hours when the issuer is unreachable), the exact issuer, the audience `authenticated`, an unexpired token of at most seven days and the issuer role `authenticated`. It returns only the pair (issuer, subject). Email, role, group, profile and `app_metadata` claims are never read for access, so a token that claims `admin` is still only whoever the link table says it is.

| Table | Meaning |
| --- | --- |
| `identity_links` | (issuer, subject) is the primary key and names one membership in one business. A member has at most one subject per issuer. The provider the person used is stored for the operator. A revoked member keeps the row as evidence and is denied. |
| `link_codes` | A digest of a one-time code the administrator issued for one unrevoked membership. It lasts 15 minutes, works once and becomes void if the membership is revoked first. |

Each request resolves the membership again inside its transaction, locks it, sets the transaction-local scope and then applies the same location grants and row policies as a password session. Receipt replay uses the same path, so a revoked member or a lost grant is refused on the next read, decision or replay.

| Situation | Answer |
| --- | --- |
| Token missing, malformed, expired, wrong issuer or audience, anonymous, or the member is revoked | 401 `UNAUTHORIZED` |
| Valid token, no link | 403 `NOT_PROVISIONED`. The app offers the link-code or first-administrator form. |
| Link code unknown, used, expired or for a revoked member | 400 `INVALID_CODE` |
| Linking a subject that already belongs to a member, or a member that already has a subject | 409 `ALREADY_EXISTS` |
| Password sign-in or enrollment in connected-only mode | 404 `NOT_FOUND` |

The administrator adds a person with `POST /v1/admin/identities`, using the user ID shown for that person in the provider dashboard, or issues a link code for an existing membership. Neither route reads an email address or domain. Closing public sign-up at the issuer is an operator setting the API cannot see. `tools/check-issuer-settings.ts` reads the issuer's public `/settings` document with the publishable key and fails when new-user sign-up is open, anonymous sign-ins are on, or a provider the app offers is not enabled. It only notes (and does not fail on) an extra enabled provider, or email or phone sign-in, because TeamFlow still grants access solely through an explicit link. The check cannot prove that a provider refuses to create a new user, so the owner acceptance case is a first sign-in with an unprovisioned account for each provider, which must end at `NOT_PROVISIONED` with no data. The app shows a button only for a provider its build configured. Per-location revocation stays an operator database action. Membership revocation is `POST /v1/admin/memberships/{id}/revoke`.

## Staff reference and roster projection

**Staff reference.** TeamFlow gives each person in a business one reference: the membership `id`, a random UUID created when the person is enrolled or added. It is the only identifier the rest of TeamFlow uses for that person. A shift is assigned to it (`employeeId`), every clock observation and time entry belongs to it, a timesheet is submitted and approved against it, and the identity link in the table above points at it. It does not change when someone moves from a password to a provider login, because the administrator links the provider subject to the existing membership. It is never the provider's user ID, an email address or the sign-in handle. A revoked member keeps the reference as evidence and is denied.

**Roster projection.** `GET /v1/roster` is the only list of people TeamFlow returns. It is a projection of the membership and grant tables, not the tables themselves: one row per person per location, with exactly six fields.

```json
{
  "id": "<staff reference>",
  "handle": "priya-raman",
  "name": "Priya Raman",
  "role": "staff",
  "locationId": "<location id>",
  "revoked": false
}
```

| Reader | Rows returned |
| --- | --- |
| Staff | 403 `FORBIDDEN` |
| Supervisor | Active staff at a location the supervisor is also granted, one row per shared location. No supervisors, administrators, revoked members or other locations. |
| Administrator | Every supervisor and staff member at every granted location. `revoked` is `true` for a revoked member. |
| Revoked reader | 401 `UNAUTHORIZED` |

At most 200 rows, sorted by name. The projection holds no issuer or subject, email, provider, password or digest. It holds no hours, approvals, pay, task contents or inferred permission. A person who works at a second location the supervisor is not granted appears only at the shared one. Granting a location, or revoking a member, changes the next read. [Roster test](../tests/roster-projection.test.ts)

Payroll and timesheet contents stay inside TeamFlow. A reader of the roster learns who may work where and nothing about what they worked. Hours, approvals and the CSV are served only by TeamFlow's own timesheet routes to the employee, a supervisor granted that location, and, for an approved revision, the administrator.

**Proposed CommerceHub directory shape (not implemented).** TeamFlow does not call CommerceHub, and CommerceHub has no such API. If its owner publishes a directory, TeamFlow needs five facts per person, the same five the administrator supplies today to `POST /v1/admin/identities`:

| TeamFlow input | Must come from the directory | Rule |
| --- | --- | --- |
| `subject` | The issuer's user ID for the person | Matched as (issuer, subject). Email and domain are never used. |
| `handle` | A stable sign-in name | 3 to 40 lowercase letters, digits and hyphens |
| `name` | Display name | 1 to 80 characters |
| `role` | `supervisor` or `staff` | TeamFlow alone decides what each role may do |
| `locationId` | The TeamFlow location the person may work at | The directory's own location key must map to it |

TeamFlow answers with the staff reference and keeps it as its own key. The CommerceHub owner would accept or change this shape in writing, and the missing contract is which directory field supplies each row above and how its location key maps to a TeamFlow location. The enablement check is one directory record added through `POST /v1/admin/identities`, followed by an administrator `GET /v1/roster` that returns that person with the same handle, name, role and location and exactly the six fields above.

## Timeclock

| Method and path | Authority | Input and output |
| --- | --- | --- |
| GET `/v1/clock/reconciled` | Staff | Own open entry, 20 recent entries and 20 recent observations with acceptance or exclusion details |
| GET `/v1/clock` | Staff | Previous client response shape with reason and decision time |
| POST `/v1/time-entries/clock-in` | Staff, granted location | Location, device capture instant and optional unscheduled reason → server receipt |
| POST `/v1/time-entries/{id}/clock-out` | Staff owning the entry | Location, device capture instant and expected version → closed receipt |
| POST `/v1/observations` | Staff, granted location | Original captured punch and associated entry or pending operation → original receipt or observation |
| GET `/v1/clock/reconciliation` | Supervisor, granted locations | Up to 30 unresolved items by receipt time. A dependent clock-out includes its original pending clock-in when available. |
| POST `/v1/observations/{id}/reconcile` | Scoped supervisor independent of the employee | `accepted` with a reason on a linked clock-out, or `excluded` with a reason and optional `includeStart`. Receipt contains the affected captures with resolution, linked interval if accepted, and counterpart if paired. |
| GET `/v1/clock/review`, POST `/v1/observations/{id}/decision` | Supervisor, granted locations | Previous client read shape and replay of existing acknowledgement receipts. Fresh acknowledgement requests receive an update-required conflict. |

[Migration 003](../migrations/003_timeclock.sql) enforces a partial unique index for open entries and an exclusion constraint for half-open intervals. The PostgreSQL clock determines effective and received time for connected punches. Device capture time is recorded separately. An existing published shift must cover the server instant at the chosen location for a scheduled punch. An unscheduled clock-in requires a reason. Clock-out checks original owner, location, expected version and chronology. The interval retains its original IANA zone and can cross midnight or a DST transition.

```mermaid
sequenceDiagram
  actor Staff
  participant Device as Native Today
  participant Local as Encrypted SQLite outbox
  participant API as Clock API
  participant DB as PostgreSQL
  Staff->>Device: Confirm clock action
  Device->>Local: Store capture and operation key
  alt Connected
    Device->>API: Send action with operation key
    API->>DB: Lock subject, commit entry, audit and receipt
  else Offline or uncertain response
    Device->>API: Retry original key through observations after reauthentication
    API->>DB: Recover committed receipt or store review observation
  end
  API-->>Device: Confirmed receipt or awaiting review
```

The request fingerprint represents the normalized punch and is common to online and observation delivery. A replay reauthorizes actor and location. If the online action committed, the observation route returns its original receipt. Otherwise the first valid observation delivery stores the capture for review. A reversed pair, missing dependency, stale entry or overlapping time remains an observation, with an explicit discrepancy. Device times greater than five minutes in the future or older than seven days are flagged. [Migration 006](../migrations/006_offline_reconciliation.sql) preserves captured rows, legacy acknowledgements and receipts. Legacy acknowledgements remain available in history and the captures return to the active worklist for an explicit decision. Acceptance requires two still-unresolved observations with the same employee, business and location. The clock-out must depend on the clock-in operation. The chosen timestamps must be ordered, have passed and fit the exclusion constraint. A reasoned exclusion can cover a pair or an individual capture. A capture against an existing online entry cannot create a second interval. If that online entry remains open, close it through the clock and use the existing reviewed correction workflow as needed.

Offline acceptance uses the original device instants. The interval, resolutions, audit, any new timesheet revision and command receipt commit together. The employee-level lock serializes the decision with punches, submissions and approvals. The stored counterpart and interval IDs trace each resolution back to its immutable captures.


## Timesheets

| Method and path | Authority | Operation |
| --- | --- | --- |
| GET `/v1/timesheets` | On-scope member | Up to 30 periods. Administrators see the latest approved revision per period. |
| GET `/v1/timesheets/page?cursor&state` | On-scope member | 30 weeks per page, start date descending. Optional `state` is one of `submitted`, `returned` or `approved` and filters on the current visible decision. The cursor is bound to the filter that issued it, so another filter refuses it. Any other or repeated parameter is refused. The administrator reads approved revisions only, so any other filter returns no weeks. Reading a filtered page changes no record. |
| GET `/v1/timesheets/{id}/corrections?cursor` | Staff or supervisor on scope | 20 corrections per page. The administrator is refused. |
| GET `/v1/timesheets/{id}` or `/revisions/{revision}` | On-scope member | Frozen UTC intervals and original captures, version, status, review and scoped correction history |
| POST `/v1/timesheets` | Staff | Submit an ended Monday-start week or resubmit a returned version. Checks open entries and unresolved observations. |
| POST `/v1/timesheets/{id}/review` | Supervisor for the location | Approve or return a submitted revision with an expected revision and reason |
| POST `/v1/timesheets/{id}/corrections` | Staff owner or scoped supervisor | Propose a changed interval and reason against a previously decided revision |
| POST `/v1/timesheets/{id}/corrections/{correctionId}/review` | Scoped supervisor independent of the proposer and employee | Accept into a superseding submission, or return with a reason |
| POST `/v1/timesheets/{id}/export` | Business administrator | Create audited CSV for one specifically approved revision |

[Migration 004](../migrations/004_timesheets.sql) binds each week to its location and IANA timezone. An entry belongs to the week in which it starts and preserves the entire elapsed UTC interval, including overnight entries. A correction may adjust an interval within the existing recorded bounds. An accepted offline pair adds one interval in its start week. For a submitted or approved week the API creates a superseding submission that preserves existing reviewed adjustments and requires period approval. Staff resubmit a returned week after reconciliation. Unresolved in-scope captures block submission and approval when their capture, receipt or linked start falls in the week. A prior approved revision and its export remain available while the new revision is reviewed. CSV quotes fields and neutralizes spreadsheet formula prefixes. The app displays selectable CSV in the authenticated session. The API returns the filename and contents for local delivery.


## Tasks

| Method and path | Authority | Operation |
| --- | --- | --- |
| GET `/v1/tasks` | Staff owner or supervisor in scope | Up to 50 tasks, open assignments first, ordered by due time |
| GET `/v1/tasks/{id}` | Current staff assignee or supervisor in scope | Task fields and current revision |
| POST `/v1/tasks` | Supervisor in scope | Assign to an active staff member at the location |
| POST `/v1/tasks/{id}/transitions` | Current staff assignee, prior assignee reporting completion, or authorized supervisor | Expected revision, action and required fields → updated task or completion report |
| GET `/v1/task-conflicts` | Original staff reporter or supervisor in scope | Up to 30 completion reports with unresolved reports first |
| POST `/v1/task-conflicts/{id}/review` | Supervisor at report location | Append one review reason while preserving the current assignment |

[Migration 005](../migrations/005_tasks.sql) applies tenant and location row policies. Each write locks the task and checks its expected revision. Task state, revision snapshot, audit event and idempotency receipt commit together. Staff can start and complete their tasks. Supervisors can edit open tasks, cancel or reassign open tasks with a reason, and reopen completed or cancelled tasks with a reason. Reassignment returns the task to assigned. Due times resolve in the location timezone, with an explicit offset choice in repeated hours.

The device records completion, device capture time, original task version and operation key in its encrypted queue. After current account scope is verified, it reuses the same operation key to deliver or recover the server receipt. When a delayed report refers to an in-progress revision held by the same staff member, the server preserves the report for review alongside the current assignment. An unauthorized or unsupported transition is rejected. A supervisor acknowledgement retains the report and leaves the current task untouched.
