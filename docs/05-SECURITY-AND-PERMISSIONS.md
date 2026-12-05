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

## Connected sign-in and revocation

Added December 5, 2026. In `federated` release mode an identity provider proves who signed in and TeamFlow decides what that person may do. **Proof is not permission.** [Contract](04-DATA-AND-API-CONTRACTS.md#connected-sign-in) · [Architecture](03-ARCHITECTURE.md#6-identity-and-federation)

| Actor | Allowed | Enforcement |
| --- | --- | --- |
| Person with a provider login and no link | Nothing except entering a one-time link code, or the first-administrator setup code while the business has none | `403 NOT_PROVISIONED`. The verified token is read for its issuer and subject only. |
| Linked member | The same role and location grants as a password member | Each request resolves the membership again inside its transaction, locks it and sets transaction-local scope |
| Administrator | Pre-enroll a provider user ID, issue a 15-minute link code, grant locations, revoke | `POST /v1/admin/identities` and the existing admin routes. No route reads an email address or domain. |
| Revoked member | Nothing | `401` on the next read, approval and replay. The app clears protected views. |

**What the API trusts.** It verifies ES256 or RS256 signatures against the issuer's published key set, the exact issuer, audience `authenticated`, expiry (at most seven days of lifetime) and the issuer role `authenticated`. Anonymous tokens are refused. It then reads two values, issuer and subject, and nothing else. Email, role, group, profile and `app_metadata` claims never affect access, so a token claiming `admin` is only whoever the link table says it is. The key cache refreshes every 10 minutes and a stale copy serves for at most 24 hours when the issuer is unreachable. With no key set ever loaded, verification fails closed.

**What the device holds.** The access and refresh tokens are in SecureStore, readable only while the device is unlocked and never copied to another device. The PKCE verifier is kept in SecureStore for one attempt and removed when the callback arrives or is abandoned. The login runs in the system browser, not a web view. Only the app's own callback address `<application ID>://auth/callback` is acted on. A callback that is a cancellation, a failure, expired or intended for another app is refused. Concurrent renewals share one refresh request because the issuer rotates refresh tokens. Sign-out asks the issuer to end the local session and always clears the device even if the issuer is unreachable. The build refuses a service or secret key in its public inputs.

**Closed enrollment.** Public sign-up is closed in three places. At the issuer, `tools/check-issuer-settings.ts` fails when sign-up is open or anonymous sign-ins are on. In the API, connected-only mode returns 404 for password sign-in and enrollment. In the app, there is no sign-up form and a provider button appears only for a provider the build configured. A first sign-in that creates an account at the issuer therefore ends at `NOT_PROVISIONED` with no data. The first business needs both a verified identity and the operator's one-time setup code.

**Per-app roles and per-location revocation.** Roles belong to TeamFlow. A grant at store A gives no access to store B. Removing the grant for A makes the next privileged operation fail, including an exact replay of an earlier receipt (`404` for a location the member no longer holds, `401` for a revoked membership). Per-location revocation remains an operator database action. [offline-export test](../tests/offline-export.test.ts) · [federation-access test](../tests/federation-access.test.ts)

**Known limits.**

- The code is tested against a synthetic issuer. No real provider, redirect or Supabase project was used, and no real-device callback was run.
- Supabase links a new OAuth identity to an existing user that has the same email address. TeamFlow maps the issuer's user ID, so a second provider that the issuer links to an already-linked user inherits that user's access. The owner must decide whether to leave automatic linking on, and test it. [Supabase identities](https://supabase.com/docs/guides/auth/identities)
- Whether Supabase's sign-up switch also stops a provider login from creating a new issuer user is not stated in the documents reviewed. TeamFlow does not depend on it, because an unlinked user gets nothing, but the owner should still confirm it for each provider.
- A short-lived access token that has already been verified stays valid until it expires, but every request still resolves the current membership, so revocation does not wait for expiry.
