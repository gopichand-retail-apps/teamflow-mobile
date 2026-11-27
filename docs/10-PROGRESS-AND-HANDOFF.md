# Progress and handoff

**November 24, 2026.** The owner approved V3 before implementation. The initial workspace contained the handoff documents in the source ZIP and no assigned Git checkout, branch, commit or remote. The TeamFlow directory is an isolated new source tree. Git metadata and remote synchronization were unavailable. The copied handoff inputs match the ZIP bytes. A project-local Codex instruction budget is present for future sessions. This implementation read both files directly.

| Reviewed input | Bytes | SHA-256 |
| --- | ---: | --- |
| [AGENTS.md](../AGENTS.md), v2.6.2 | 69,680 | `ed3442d9bb56d176ccfb916477bd26950a78598ebdbbe1f8f6766be984136643` |
| [V3 TeamFlow specification](../01_REACT_NATIVE_TEAMFLOW.md) | 60,338 | `f59a118e30e603cd6a9aa7afada0d878d879ac7c7a064f026a50c621eb6b462d` |

TF-01 delivers the local setup and published schedule workflow. Read the [acceptance evidence](06-TEST-AND-ACCEPTANCE.md), [release evidence](RELEASE-EVIDENCE.md) and [backlog](09-IMPLEMENTATION-BACKLOG.md) before extending it. Retain the versioned migrations, test isolation and fixed TeamFlow scope. The owner can repeat the workflow using the [synthetic onboarding steps](REAL-DATA-ONBOARDING.md). After verification, the project database was empty and no disposable test databases remained. The TeamFlow emulator, Metro and PostgreSQL were stopped. The native artifacts and documented evidence remain available locally.

**November 26, 2026.** Work continued under the owner's approval. TF-02 added online clock-in/out, durable local observation and scoped supervisor acknowledgement. The build, Android workflow and cold PostgreSQL restore were verified with synthetic records. The build introduced additive schema 003. [Current test evidence](06-TEST-AND-ACCEPTANCE.md) · [Android evidence](RELEASE-EVIDENCE.md#android-timeclock-witness)


TF-03 added schema 004 with weekly snapshots, scoped approval and return, independent correction decisions and audited CSV. The synthetic assumptions are Monday-start location weeks, immutable original clock captures and adjustments within recorded intervals. Tests exercise both DST changes and old/new export readback. The Android witness submitted, approved and opened CSV for an eight-hour week. [Timesheet contract](04-DATA-AND-API-CONTRACTS.md#timesheets) · [Release evidence](RELEASE-EVIDENCE.md)


**November 27, 2026.** TF-04 added schema 005 and the local Tasks workflow. Android produced and recovered a completion after force-stop while a supervisor reassigned the task through the API. The supervisor's review preserved the reported note and the second assignee's revision. Development and evidence remain in the TeamFlow directory. TF-05 reminders, the full permission and handover matrix, native iOS and field acceptance remain open. [Task contract](04-DATA-AND-API-CONTRACTS.md#tasks) · [Native witness](RELEASE-EVIDENCE.md#android-task-witness)

The dedicated TeamFlow test services were stopped. The schema 005 development database was empty and all disposable fixture databases were removed after verification.

TeamFlow Git metadata appeared during the November 27 verification. The final inspection found the `main` branch with no commits, staged files or configured remote.
