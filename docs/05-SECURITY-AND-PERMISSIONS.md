# Security and permissions

| Actor | Allowed | Enforcement |
| --- | --- | --- |
| Administrator | Own business setup, locations, enrollment and membership revocation | Server role and business checks. The administrator cannot revoke the administrator account. |
| Supervisor | Read and modify schedules for granted locations. Read roster for those locations. | Server role, business, location and active assignee checks plus schedule row policies |
| Staff | Read their own published and cancelled shifts and granted locations | Server subject/tenant filters and PostgreSQL schedule row policies |
| Unauthenticated | Health, local sign-in or a valid setup/enrollment attempt | Host, origin, request-size and rate checks. Setup and enrollment codes expire after 15 minutes and are consumed transactionally. |

Passwords use per-user salts and scrypt with N=32768, r=8 and p=3. Passwords support paste and native password entry. Sessions are random 256-bit bearer values, stored as digests in PostgreSQL and in SecureStore on the device. Expiry is eight hours. Revocation removes the membership's active sessions. When offline sign-out is chosen, the device clears its copy and remote revocation remains unconfirmed. The bearer is excluded from browser storage and the JavaScript bundle.

The local API binds to IPv4 loopback, rejects browser Origin/Fetch Metadata and unexpected Host values, and limits concurrent connections, total dynamic requests and password work. Its app login has table/column grants. Schedule policies deny access without transaction-scoped identity context. The authenticated API sets that context from current server-side membership. Keep the application database role private. The migrator owns the schema and can perform maintenance.

| Data | Destination and trigger | Retention or deletion control |
| --- | --- | --- |
| Credentials and enrollment proof | Local API during setup, enrollment or sign-in | Passwords are salted KDF hashes and codes are digests. Operator data retention is pending. |
| Session token | OS credential storage and authenticated loopback requests | Eight-hour expiry, sign-out and administrator revocation |
| Shifts, revisions and audit | Dedicated loopback PostgreSQL | Immutable application audit and revisions. Only the owner operates backups or retention. |
| Request failures | Local API process stderr | Generic code and correlation ID. No request bodies or tokens. |
| Provider traffic | Local dependency resolution/build tools when packages are needed | No remote runtime analytics, messages or synchronization are configured. |

Time entries and device captures use tenant and employee row policies. Worklist access requires a supervisor's location grant and a separate principal. Decisions are append-only and require a reason. The administrator retains directory authority only. Authentication and current scope are rechecked before reusing a receipt.

The Android outbox stores ciphertext in SQLite. Expo Crypto seals each capture with AES-256-GCM using an OS-backed, device-only scoped key and binds the ciphertext to the scope and operation key. A hashed scope, operation UUID and queue state remain as metadata. Each active scope can read only its own captures after authentication. Account handover shows counts and retains encrypted unsent records for the originating member. The authenticated member can explicitly discard rejected records from the corresponding sync screen. Native backup and restore of an outbox were not exercised.

Future review includes durable operator recovery for the only admin, retention, database/export encryption, release TLS, least-privilege deployment and physical-device handover. Development records remain synthetic. [Acceptance](06-TEST-AND-ACCEPTANCE.md)


Timesheet staff read their own periods. Supervisors read and review periods for granted locations. The administrator's API reads approved revisions and exports them, with a recorded audit event. A correction decision requires a supervisor independent of the employee and proposer. Period and correction decisions are append-only. Export content stays in the local request and the active mobile view.


Task reads use current assignee or supervisor location scope. A former assignee can deliver a completion only for an in-progress revision they held at that location. Scope is checked again before a replay or review. Task revisions and completion reports are append-only. The device uses the existing encrypted SQLite store with separate per-account scopes for task completions and clock punches. Sign-out closes the session and retains each account's unsent records under its own encrypted scope. [Task contract](04-DATA-AND-API-CONTRACTS.md#tasks)
