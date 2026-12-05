# Requirements traceability

| Requirement | Slice status | Verification reference |
| --- | --- | --- |
| V3 approval, standalone cost and existing-app separation | Approved and implemented locally | [Handoff](10-PROGRESS-AND-HANDOFF.md), [cost](INFRASTRUCTURE-AND-COST.md) |
| TF-01 empty setup, scoped roles, real schedule publication | API and Android emulator tested | [Acceptance](06-TEST-AND-ACCEPTANCE.md) |
| TF-01 overlap, midnight/DST, tenant denial, session revocation | Implemented. API tested. | [Acceptance](06-TEST-AND-ACCEPTANCE.md) |
| TF-01 Today after canceled shifts, overnight work and store-local DST boundaries | API and PostgreSQL tested | [November 28 evidence](RELEASE-EVIDENCE.md#november-28-2026-production-preparation) |
| TF-01 native development flow, cold start, UI evidence | Android emulator tested | [Release evidence](RELEASE-EVIDENCE.md) |
| TF-02 clock and durable queue | API and Android emulator tested | [Acceptance](06-TEST-AND-ACCEPTANCE.md) · [Android witness](RELEASE-EVIDENCE.md#android-timeclock-witness) |
| TF-03 weekly submission, scoped review, superseding correction, export | PostgreSQL and API tested. Submission, approval and CSV also verified on Android. | [Acceptance](06-TEST-AND-ACCEPTANCE.md) · [Android witness](RELEASE-EVIDENCE.md#android-timesheet-witness) |
| TF-02/03 exact offline reconciliation, immutable capture, superseding approval and replay | PostgreSQL and API tested | [November 28 evidence](RELEASE-EVIDENCE.md#november-28-2026-production-preparation) |
| TF-04 tasks | PostgreSQL, API and Android reassignment conflict verified | [Acceptance](06-TEST-AND-ACCEPTANCE.md) · [Android witness](RELEASE-EVIDENCE.md#android-task-witness) |
| TF-05 foreground/refresh/sign-out | Android emulator tested | [Flow](02-USER-FLOWS-AND-UX.md), [native evidence](RELEASE-EVIDENCE.md) |
| TF-05 reminders, offline handover, field, performance and accessibility gates | Pending | [Backlog](09-IMPLEMENTATION-BACKLOG.md) · [Performance and accessibility](08-PERFORMANCE-AND-ACCESSIBILITY.md) |
| Offline observation to approved CSV: 2 online h + 3 offline h = 5 approved h = CSV duration, across both DST changes, with replay, independent approver, frozen revisions and revocation | PostgreSQL and API tested with an independent SQL oracle. No new device run. | [offline-export test](../tests/offline-export.test.ts) · [Evidence](RELEASE-EVIDENCE.md#december-5-2026-connected-identity-and-the-offline-to-export-proof) |
| Timesheet review-state filter that never changes an approved week | PostgreSQL and API tested. No new device run. | [review-filter test](../tests/review-filter.test.ts) |
| Sign-out with queued work, then another member signs in | Node-side outbox harness with Expo native fakes. Earlier Android witness unchanged. | [device-outbox test](../tests/device-outbox.test.ts) |
| Connected sign-in: Supabase issuer, four providers, explicit (issuer, subject) link, closed enrollment, revocation on read, approval and replay | Tested against a synthetic issuer. No real provider, project or device callback. | [Contract](04-DATA-AND-API-CONTRACTS.md#connected-sign-in) · [Security](05-SECURITY-AND-PERMISSIONS.md) |
| Minimal authorized roster projection; per-app roles; per-location revocation | PostgreSQL and API tested | [roster test](../tests/roster-projection.test.ts) |
| Neon qualification, migration 008 forward and rollback | Provider-neutral tool and rollback rehearsed on local TLS PostgreSQL. No Neon database. | [Infrastructure](INFRASTRUCTURE-AND-COST.md#neon-and-supabase-pilot-qualification) |
| CommerceHub workforce directory | Proposed only. Not implemented, called or changed. | [Architecture](03-ARCHITECTURE.md#1-scope-and-ownership) |
