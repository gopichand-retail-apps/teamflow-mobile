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
