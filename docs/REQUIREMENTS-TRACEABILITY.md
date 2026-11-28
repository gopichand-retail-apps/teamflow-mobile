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
