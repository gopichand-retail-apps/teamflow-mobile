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

## December 5, 2026 intake: connected identity and the offline-to-export proof

Branch `teamflow/connected-identity-and-offline-export` starts from reviewed commit `88a914e` (`teamflow/pending-work-and-review-pagination`). `git fetch origin --prune` found `origin/main` at `0d1d4c8`, which `git merge-base --is-ancestor` confirmed is already in the branch history, so there was nothing to merge. The working tree was clean. The owner copy of the universal standard is v2.6.3 (71,706 bytes, SHA-256 `c328b3eca16ca6957755c638aacdf9b9278d52eb2e7eeccd9965fe111375cceb`); the repository copy is v2.6.2. The newer text adds operator-facing README and architecture rules, workforce-federation rules and an invariant-first testing rule. This work follows the newer copy. No shared rule file was edited.

Baseline at `88a914e` on Node 24.15.0: typecheck, lint, format and content checks passed. The four named test files passed 7 of 7. One full `npm.cmd run coverage` run failed 1 of 24 (`TF-01 overlapping publications contend on separate PostgreSQL connections`, 1.5 s observation window) while other processes were loading the machine, and a second run passed 24 of 24.

| Gap | Observed in this checkout | Planned change |
| --- | --- | --- |
| G1 Flaky window | The overlap test gives both blocked requests 1.5 s to reach their locks. It took 8 s under load. | Widen the polling bound. Keep the assertion. |
| G2 Export equality | No test compares a 5-hour approved week with its CSV durations, and no CSV test crosses both DST changes. | Invariant tests with an independent SQL oracle. |
| G3 Late replay | Receipt replay after approval is covered. Replaying the delayed punches themselves after acceptance and export is not. | Test that totals, revisions and CSV bytes are unchanged. |
| G4 Review filter | Reviewers page through every week to find submitted ones. | Add a state filter to `GET /v1/timesheets/page`, bind cursors to it, prove an approved week and its export do not change. |
| G5 Handover | Queue isolation between members is proven only by the Android witness. | Run the real outbox module under Node with a faithful SQLite, crypto and SecureStore substitute. |
| G6 Revocation | Revoked members are denied on reads. Approval and replay denial after revocation, and per-location grant loss on a privileged replay, are not asserted together. | Consolidated test. Per-location revocation remains an owner-path database operation. |
| G7 Identity | Only owner-provisioned scrypt sessions exist. No issuer verification, no issuer/subject mapping, no provider sign-in, no closed-enrollment proof. | Migration 008, verifier, explicit link and pre-enrollment paths, federated mode, provider buttons driven by configuration, issuer settings check. |
| G8 Neon | No provider-neutral qualification covers pooled-connection scope reset, role limits and restore. | Qualification tool run on local PostgreSQL, plus the existing release witness. |
| G9 Docs | README and architecture guide do not teach the offline-to-export path or enumerate screens and roles from source. | Rewrite README, expand architecture in place, update release evidence. |

Order: G1, then the tests that can fail today (G2, G3, G6), then G4, G5, G7, G8, then documentation and the native check.

Status log (updated as each gap closes):

- G1 closed. The overlap test now allows 15 s for both writers to reach their row locks and still asserts the same outcome.
- G2, G3, G6 closed with no product defect found. `tests/offline-export.test.ts` proves 2 online + 3 offline accepted hours export as 5 hours across the November and March DST changes, that replaying the delayed punches (same key and fresh key) changes nothing, and that a revoked reviewer is denied on read, approval and replay.
- G4 closed. `GET /v1/timesheets/page` accepts one optional `state` (`submitted`, `returned`, `approved`) beside the cursor. Cursors are bound to the filter that issued them, the unfiltered scope string is unchanged, and any other or repeated parameter is refused. `tests/review-filter.test.ts` checks every filter against a SQL oracle, shows an approved week, its revisions, its review row, its audit trail and its export bytes are identical before and after, and a mutation that ignores the filter fails it.
- G5 closed and found one defect. The 50-record outbox bound counted the whole device, so a member who signed out with a full queue locked the next member out of recording time, and the next member could neither see nor clear those rows. The bound now counts each member's clock, task and task-creation records together. `tests/device-outbox.test.ts` runs the real `clock-outbox.ts` and `clock-sync.ts` under Node with substitutes only for the three Expo native modules (`tests/fakes`). Mutations that drop the member from the scope or unbind sealed rows from their operation each fail it.
- G7 closed. Migration 008 adds `identity_links` and `link_codes` and makes the password hash optional. A verifier checks the issuer's signature, issuer, audience, expiry and role and returns only (issuer, subject). Access comes from an explicit link made by operator pre-enrollment or a one-time code. `federated` release mode closes password sign-in and enrollment (404). The app does PKCE in the system browser for Google, Microsoft (Azure), Apple and Facebook, keeps tokens in SecureStore, renews once for concurrent callers and shows a button only for a configured provider. The Android build refuses a partial or secret-bearing input set. `tools/check-issuer-settings.ts` checks that public sign-up and anonymous sign-ins are off. Tests cover each provider's callback, cancellation, expired session, unprovisioned first sign-in and revoked membership, plus a shared agreement case (one subject, member M, store A granted, store B not, revoke A, next privileged operation and replay fail). Everything runs against a synthetic issuer. **No Supabase project, provider registration or real-device callback exists.**
- G8 closed except for one witness. `tools/check-database.ts` and `server/database-check.ts` qualify any PostgreSQL service for TeamFlow: version, TLS, restricted runtime role, grants, row security, scope and timeouts that end with each transaction, advisory locks, `btree_gist` and exclusions, schema version, and a static scan for constructs a transaction pooler breaks. It passed 12 of 12 on the local TLS rehearsal cluster after migration 008 and failed only the schema-version check before it, as expected. `deploy/rollback-008.sql` returns v8 to v7 only while no identity data exists. On the rehearsal data (24 tables, 185 rows) a fingerprint was identical before migration, after migration, after rollback and after migrating again. **The release database witness (`tools/release-db-witness.ts`) was not re-run.** It needs a fresh empty `teamflow_rehearsal` database, and creating one required the rehearsal cluster's administrator secret. The permission system declined that read and I did not retry or work around it. The witness last passed on November 30, 2026 against schema v7. No Neon project was created or contacted.
- G9 closed. README rewritten operator-first, architecture expanded in place, release evidence updated, and the security, build, infrastructure, acceptance, traceability and API contract documents extended. Eight existing screenshots are used and no new device capture was made.
- G10 closed after commit `8054e78`: public documentation and screenshots. The README screenshots were recaptured from the development build with a fictional store, the README and the outbox explanation no longer carry dated verification prose, the walkthrough now shows the 2 h + 3 h = 5 h ledger, the staff reference and the roster projection, and `tests/replay-attribution.test.ts` asserts the server side of "another employee cannot submit the previous employee's queue". Commands, environment and outcomes are in the [release evidence](RELEASE-EVIDENCE.md#december-5-2026-readme-screenshots-roster-contract-and-replay-attribution).

Open items after this work:

| Item | Owner | Next step |
| --- | --- | --- |
| Four npm advisories in Expo build tooling (`expo` 58.0.24–58.0.26, `@expo/fingerprint`, `minimatch`, `cross-spawn`), reported by `npm.cmd audit` on December 5, 2026. The earlier record of zero advisories was true when written. | Owner | Upgrade Expo to 58.1.1 or later, then repeat the native build and bundle exports and re-run the audit. Not done here because it changes the native toolchain. |
| Re-run the release database witness | Owner, with the rehearsal cluster secret | Recreate `teamflow_rehearsal`, migrate, run the witness, record it |
| Supabase projects, provider registrations, redirect allow-list, real-device callback checks | Owner | [Owner actions](RELEASE-EVIDENCE.md#owner-actions-and-open-gates-for-connected-release) |
| Neon project, roles through SQL, `check-database.ts` on pooled and direct strings | Owner | [Infrastructure](INFRASTRUCTURE-AND-COST.md#neon-and-supabase-pilot-qualification) |
| CommerceHub workforce directory | CommerceHub owner | Proposal only. TeamFlow made no change there. |
| New Android witness for the Timesheets filter and connected sign-in | Owner with the TeamFlow emulator | Extend the existing witness scripts |

The work through G9 is committed on branch `teamflow/connected-identity-and-offline-export` as reviewed commit `8054e78`. The G10 changes are uncommitted in the working tree. Nothing was pushed, deployed or provisioned.
