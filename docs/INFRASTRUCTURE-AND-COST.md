# Infrastructure and cost

Operating budget for this slice is $0 incremental on existing local hardware.

| Resource | Allocation and controls | Official reference |
| --- | --- | --- |
| PostgreSQL on Windows | One dedicated loopback cluster on existing storage. The Windows test used the local 18.7 binaries from the embedded-postgres redistribution. No hosted DB allocation. | [PostgreSQL downloads](https://www.postgresql.org/download/windows/) · [Binary redistribution](https://github.com/leinelissen/embedded-postgres) |
| Node, npm and Expo | Local dependencies and Metro. Lockfile pins package integrity. Metro binds loopback. Expo telemetry and remote operation are disabled in the documented build workflow. | [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) |
| Android build and test | Existing Android SDK, locally installed CMake/JDK and emulator. No remote build quota. | [Expo local development](https://docs.expo.dev/get-started/set-up-your-environment/) |
| iOS | Local Mac and Xcode required for native verification. Windows can generate a JavaScript bundle. | [Apple development resources](https://developer.apple.com/help/account/basics/about-your-developer-account) |

References reviewed November 24, 2026. No provider accounts, billing settings, cards, cloud quotas, external delivery or paid fallbacks were allocated. Local packages may require registry access during installation. A future service needs verified billing linkage, commercial eligibility and enforceable capacity before use.

## Proposed synthetic hosted pilot

| Item | Candidate configuration and release gate |
| --- | --- |
| API | One TeamFlow HTTPS Worker with a separate, explicitly selected pilot profile and request limits. Keep the existing Node loopback listener and local host checks for IT. Qualify the Worker entry point, request validation, authorized origins, redacted logging, health/readiness and measured CPU before activating it. |
| Database | One dedicated Neon PostgreSQL project and a region approved by the owner. Use a direct TLS connection for a migration owner and a separate least-privilege runtime role through Hyperdrive with query caching disabled. Disable HTTP caching for protected responses. Keep database URLs in protected configuration and distribute public HTTPS configuration only to the mobile app. [Driver and transaction pooling](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/) · [Query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/) |
| Identity | Evaluate an approved issuer, enrollment and recovery channel. Link verified issuer and subject to TeamFlow membership. Verify signature, issuer, audience, expiry, revocation and current site grants on replay. The local scrypt, bootstrap and throttling paths require separate Worker compatibility and load qualification if retained. |
| Storage and runtime qualification | Apply migrations through [006](../migrations/006_offline_reconciliation.sql) to a fresh synthetic target and a restored v5 copy. Neon lists `btree_gist`. Verify installation by the migration role, both exclusion constraints, RLS with the app role, one connection from `BEGIN` through `COMMIT`, transaction-local identity reset between reused connections, concurrent review, cold wake and dropped replies. [Neon extensions](https://neon.com/docs/extensions/pg-extensions) |
| Public pages and operations | Reserve approved public HTTPS privacy/support URLs. Keep those pages separate from workforce data. Assign an operations owner and support contact. Track request failures, latency, cold wake, pending review age and quota headroom without capture text, employee identifiers, credentials or exports in operational logs. |

### Capacity estimate

The planning scenario is 30 synthetic participants at 32 requests per day each plus 120 supervisor and administration requests. That is **1,080 requests/day**. Reserving 24 database statements per request gives **25,920 statements/day**. A busy hour with 300 requests allows 7,200 statements. These are allowances for the test design. Measure actual statements, per-request Worker CPU and p95 latency, cold-wake delay, database transfer and storage before using them as forecasts.

Workers Free shows 100,000 requests/day and 10 ms CPU per request. Hyperdrive Free has a separate 100,000-statement daily limit and refuses further operations of that type at capacity. Verify available account-wide headroom and thresholds with the owner before allocation. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)

Neon Free lists 100 CU-hours and 5 GB transfer per project per month, 1 GB database storage per project, 20 GB across projects and an instant-restore limit of six hours or 1 GB of changes. At 0.25 CU for eight active hours on 22 days, the example uses 44 CU-hours. Continuous activity at 0.25 CU uses about 180 CU-hours in a 30-day month. A 40 KB transfer allowance across 1,080 daily requests gives about 1.3 GB/month, which must be checked against actual provider-side transfer. Obtain the current plan, region, account usage, terms, data handling, backup cost, identity/enrollment cost and hard limits. The pilot estimate is **$0 incremental subject to qualification**. [Neon pricing and limits](https://neon.com/pricing) · [Neon terms](https://neon.com/platform-terms)

### Migration and rollout

1. The owner approves the named operations and support roles, provider eligibility, capacity, region and synthetic pilot. Establish the recovery point and recovery time objectives and an owner-controlled encrypted backup destination before retaining meaningful records.
2. The database operator restores a v5 backup into an isolated target. Capture counts and IDs for employees, locations, entries, raw observations, legacy decisions, reviews, receipts and audit events. Reconcile revision totals and exports. Apply v6 once and verify repeat application. Previously acknowledged punches require disposition and prior approvals keep their history. Repeat the recovery exercise with accepted pairs and compare the resulting receipts, links and exact totals. Record achieved recovery point and elapsed time.
3. Keep hosted writes paused during cutover. Stop v5 API instances before migrating, then start only the schema-v6 API and verify readiness. Release the updated mobile client to authorized synthetic testers. If a failure occurs, hold approvals and exports and repair forward on v6. Restore a pre-cutover copy only with a verified write freeze or a reviewed plan to account for newer receipts and captures.
4. The pilot operator validates actual capacity and concurrency over the intended HTTPS route. Test fail-closed behavior for each quota and under cold wake. The app must show disconnected or pending status, preserve scoped offline captures and retry with the same keys. Pause publication, approval and exports during a quota suspension and reconcile after recovery.
5. The owner approves employee notice, correction and appeal procedures, who may read or export timesheets, retention/deletion by data class and incident handling before any real shifts. Physical Android scope-revocation and process-death tests under the intended distribution channel are separate from the synthetic service pilot.
## V7 Node HTTPS deployment rehearsal

The deployable baseline is a single Node 24 process and a dedicated PostgreSQL database per environment. The service file and public settings are reviewable in [deploy](../deploy/). The HTTPS listener can sit behind an approved TCP pass-through entry point which preserves the original host. The staging and production app each compile one origin. The server enforces that host, rejects browser-origin requests, sends `no-store` for authoritative responses and requires a valid certificate matching the configured origin. Use server trust for PostgreSQL with certificate validation and a private database network where available.

- The operator creates separate `teamflow_staging` and `teamflow_production` databases. Each is owned by `teamflow_migrator`. Provision `teamflow_app` as a login with no superuser, database creation, role administration, replication, row-policy bypass or migration-role membership. Apply the dedicated database grants as the migration owner. The ordered migrations install `btree_gist`, table constraints, policies and object-level grants. Give the API process only its runtime URL and service TLS key. The migration and bootstrap credentials stay in an operator-controlled store. [Role setup](../deploy/database-roles.sql)
- Deploy by source checkpoint and frozen npm install. Give the service a protected environment file and private key readable by its designated OS identity. Use the [example runtime manifest](../deploy/runtime.env.example). Run `npm run migrate:release` against a verified dedicated database using the migration-only settings. Launch `npm run api:release` under the runtime account and verify `GET /healthz` and an enrolled test login. First-owner setup uses the migration credential in an interactive terminal and temporary bootstrap enablement. Deliver the short-lived one-use code through an approved channel, then disable bootstrap and restart the service.
- Rehearse on a clean database and a copy of the previous schema. Compare membership IDs, schedule revisions, intervals in integer milliseconds, approved CSV totals, task versions, outstanding observation IDs, command receipts and audit counts. Migration 007 adds indexes. Apply during an approved window with a backup and estimate lock time on representative data. The previous API requires an exact schema version. A compatible forward repair keeps the indexes and existing records. If recovery needs a database restore, stop writes, restore a protected snapshot into an isolated target and reconcile any receipts after the snapshot before reopening.
- The release operator monitors readiness failures, restart count, redacted correlation events, session failure and request rates, pool waits, latency and age of unresolved work. Keep identifiers, credentials, URLs containing secrets and work notes out of service logs. Treat the existing small per-instance limiter as a single-process bound. Before adding replicas, qualify shared admission and database capacity. On quota or outage, show retry feedback, keep uncertain operations pending and replay their original keys after reauthentication. Halt rollout if confirmed work duplicates, disappears or crosses a grant boundary.
- Rehearse encrypted backup and restore in a separate environment. Use consistent PostgreSQL custom-format dumps with encryption in transit and at rest, restrict access to the operator, and verify checksum, restore logs, record counts, receipts, and exact approved totals. Record RPO as the time between the last restored commit and the stopped write point. Record RTO from recovery start to verified readiness and a successful replay. The operator owns keys, rotation, restores and the incident runbook. Confirm named owners, approved retention, deletion and recovery objectives before using staff records.

### Cost and qualification

The local rehearsal uses existing hardware and $0 incremental services. A proposed pilot of 10 active people at 24 API requests each per shift uses about 240 requests per workday. At an assumed 12 PostgreSQL statements per request that is 2,880 statements per day. At a busy-hour assumption of 120 requests, that is about two requests per minute and 1,440 database statements per hour before health probes and retries. Measure scrypt login CPU, connection/statement usage, active compute duration, cold wake, storage, egress and encrypted backup costs on the selected service. These estimates do not establish provider eligibility or available quota.

Cloudflare Workers and Neon remain candidates subject to the earlier compatibility and account gates. The tested Node listener and its scrypt runtime need separate qualification before a Worker deployment. Use no hosted fallback when current account headroom is unknown. The owner selects the operator, service, zero-cost eligibility and separate staging and production origins before external deployment. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Neon plans](https://neon.com/pricing)

## Neon and Supabase pilot qualification

Prepared December 5, 2026. **Nothing was created.** No Supabase project, Neon project, provider registration, domain or account exists, and no cloud resource was contacted. The pilot shape is: Supabase Auth is the issuer, Neon PostgreSQL holds the data, and one owning TeamFlow HTTPS API sits between the app and both. The app never sees a database address, a database login or a Supabase service key. The mobile build carries only the issuer's public URL and publishable key. [Connected sign-in contract](04-DATA-AND-API-CONTRACTS.md#connected-sign-in) · [Security](05-SECURITY-AND-PERMISSIONS.md)

```mermaid
flowchart LR
  App[Mobile app] -->|PKCE login| Supa[Supabase Auth, one project per environment]
  App -->|HTTPS, access token| API[TeamFlow HTTPS API, owner-hosted]
  API -->|public keys, cached| Supa
  API -->|TLS, runtime login| Neon[(Neon PostgreSQL, one project per environment)]
  Ops[Operator terminal] -->|migration login, direct string| Neon
```

### What is qualified and what is not

| Question | Answer |
| --- | --- |
| Can the existing workforce PostgreSQL run on Neon? | The schema needs PostgreSQL 18, `btree_gist`, row-level security, transaction-local scope and a login with no bypass attribute. Neon creates PostgreSQL 18 by default and lists `btree_gist`. [Neon extensions](https://neon.com/docs/extensions/pg-extensions). `tools/check-database.ts` proves the rest on the real target. It passed 12 of 12 checks on a local TLS PostgreSQL 18.7 cluster and has **never been run against Neon**. |
| Does pooling break scope? | TeamFlow sets identity with `set_config(..., true)`, timeouts with `SET LOCAL` and locks with `pg_advisory_xact_lock`. All end with the transaction, so a transaction-mode pooler can reuse the connection. Neon's pooler runs PgBouncer in transaction mode and does not support session `SET`, `LISTEN`/`NOTIFY`, `WITH HOLD` cursors, SQL-level `PREPARE`, temporary tables or session advisory locks. [Neon connection pooling](https://neon.com/docs/connect/connection-pooling). The check also scans the server source for those constructs and found none. |
| Which connection string for what? | Runtime API: try the pooled string (hostname with `-pooler`) and confirm with the check. Migration, backup and `pg_dump`: always the direct string. Run `tools/check-database.ts` against the pooled string and then the direct string, and keep both outputs. |
| Roles | Create `teamflow_migrator` and `teamflow_app` with SQL as the project owner. Roles made in the Neon console receive `neon_superuser`, which includes row-security bypass and would fail the runtime-role check. Apply [database-roles.sql](../deploy/database-roles.sql). |
| URL form | The release URL names the exact host, an explicit port, the database `teamflow_<profile>` and `teamflow_app`, with no query string. Remove a trailing `?sslmode=...`. Certificate verification stays on. |

### $0 capacity estimate

Planning scenario: 30 synthetic members at 32 requests per day plus 120 supervisor and administration requests, or **1,080 requests per day** and about **25,920 statements per day** at the reserved 24 statements per request. These are allowances for test design, not forecasts. Measure before relying on them.

| Resource | Free limit checked December 5, 2026 | Planning use | Result |
| --- | --- | --- | --- |
| Neon compute | 100 CU-hours per project per month. [Neon Free limits](https://neon.com/faqs/free-plan-limits-and-quotas) | 0.25 CU for 8 active hours on 22 days is 44 CU-hours. Continuous 0.25 CU is about 180 CU-hours. | Fits when the database idles overnight. A 24-hour pilot would exhaust it, and Neon then suspends compute until the next period. |
| Neon storage | 1 GB per project, 20 GB across projects | A synthetic pilot is far below 1 GB. Receipts are kept 7 days for replay, audit and revisions are kept. | Not a constraint at pilot size. |
| Neon transfer | 5 GB public transfer per project per month | 1,080 requests × 40 KB is about 1.3 GB per month. | Fits. Check actual provider-side transfer. |
| Scale to zero | Always on for Free, suspends after 5 minutes idle. Resume is typically a few hundred milliseconds per Neon. [Neon scale to zero](https://neon.com/docs/introduction/scale-to-zero) | TeamFlow's release pool waits up to 3 s for a connection, statements stop at 4 s and the app gives up at 5.5 s. | A normal wake fits inside those limits. A slow wake fails closed with a retryable error and pending work stays on the device. **Unmeasured on Neon.** |
| Supabase Auth | 50,000 monthly active users on Free. [Supabase pricing](https://supabase.com/pricing) | 30 users | Fits. |
| Supabase projects | Two active free projects per organization. A free project pauses after a week of low activity. [Pausing](https://supabase.com/kb/faqs/platform/free-project-pausing) | Staging and production take both slots. | A paused issuer stops new sign-ins and refreshes, and the API's key cache expires after 24 hours, so a quiet week can lock people out. Keep the project active or accept that. Data in Neon is unaffected. |
| API host | Not provided by Neon or Supabase | The owner must choose where the Node 24 listener runs. The earlier Cloudflare Worker idea needs its own entry point, which is not built. | **The $0 claim covers only Neon plus Supabase.** An API host with $0 cost is an open owner decision. |

The pilot estimate is **$0 incremental for the two providers within these limits, subject to the owner's actual plan, region and terms**. Free-plan limits change, so confirm them on the day the owner signs up.

### Migration 008 rollout and rollback

Migration 008 is additive. It creates `identity_links` and `link_codes` and makes `memberships.password_hash` nullable so a person who signs in through the issuer needs no TeamFlow password. [Migration](../migrations/008_identity_links.sql)

1. Take a backup and note the receipt count. Stop the API.
2. As `teamflow_migrator`, run `npm.cmd run migrate:release`. The previous API stops reporting ready because it expects exactly version 7, so do not leave it running.
3. Start the version 8 API and check `/healthz`. Choose `password` or `federated` in `TEAMFLOW_RELEASE_IDENTITY`. There is no default.
4. In connected mode, add each person through `POST /v1/admin/identities` or link codes before telling them to sign in.

**Rollback.** [rollback-008.sql](../deploy/rollback-008.sql) runs as the migration owner and returns schema 8 to 7 only if no identity was ever linked, no link code exists and every member still has a password. Otherwise it stops with an explanation, because dropping the tables would destroy evidence or leave people who cannot sign in. In that case, restore the backup taken before migration 008 and reconcile receipts created after it. [Migration and rollback rehearsal](RELEASE-EVIDENCE.md#december-5-2026-connected-identity-and-the-offline-to-export-proof)

### Before the owner switches on connected mode

Each item names its owner and how to know it is done.

| Item | Owner | Acceptance check |
| --- | --- | --- |
| Create separate Supabase projects for staging and production | Owner | `node tools/check-issuer-settings.ts` reports public sign-up closed, anonymous sign-ins off and the chosen providers enabled |
| Register Google, Microsoft (Azure), Apple and Facebook apps and add each to its project | Owner | Each provider's real sign-in returns to the app. Test cancellation, expired session, an unprovisioned first sign-in and a revoked member for each provider. |
| Allow-list the app callback `<application ID>://auth/callback` at the issuer | Owner | A real device completes the redirect. This was not exercised. |
| Confirm automatic linking behavior | Owner | Sign in with two providers that share an email address and confirm access follows the subject the operator linked. Supabase links a new OAuth identity to an existing user with a matching email, so decide whether to rely on that. [Supabase identities](https://supabase.com/docs/guides/auth/identities) |
| Create Neon projects and roles with SQL | Owner | `tools/check-database.ts` passes on the pooled and the direct string |
| Choose and qualify an API host | Owner | `/healthz` over HTTPS and the release database witness pass |
