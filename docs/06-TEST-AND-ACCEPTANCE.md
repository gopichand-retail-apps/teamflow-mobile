# Test and acceptance

Run `npm.cmd test` against a dedicated loopback cluster. Each integration suite creates and drops a randomly named PostgreSQL database. Tests use the same restricted database role as the API. [Fixture](../tests/fixture.ts)

| Check | Evidence |
| --- | --- |
| Fresh business and scope | `workforce.test.ts` runs migrations twice, consumes the setup and enrollment codes once, enrolls distinct roles and checks account, location and tenant denial. |
| Overnight and DST | `time.test.ts` checks both daylight-saving offsets, local gaps and repeated hours. `workforce.test.ts` publishes an overnight fall transition and compares UTC start/end. |
| Publication consistency | The concurrent publish test waits until two API transactions are blocked on separate PostgreSQL connections before releasing them. It asserts a single visible shift and audit event. |
| History and persistence | A fresh API listener/pool and a second staff session read the same shift ID and republished revision. A separate PostgreSQL restart witness confirmed the stored shift and audit history survived a full engine restart. Cancellation retains the prior revision and frees the time interval. |
| Request recovery | `guard.test.ts` checks replay, changed payload conflicts, cache/tenant row policies, expired sessions, cursor pages and malformed input. |
| Native witness | [Release evidence](RELEASE-EVIDENCE.md). |

## Results on November 24, 2026

- Node 24.15.0 with PostgreSQL 18.7. Six tests passed under `npm.cmd run coverage`.
- Coverage for the included server/domain modules was 98.31% lines, 90.97% branches and 100% functions. The aggregate 90% gates passed. Identity was 100% on the measured dimensions and schedule branch coverage was 94.20%, below the 95% critical target. Statement, mobile UI and changed-code percentages remain unmeasured.
- Typecheck, lint, format and bundled content checks passed. The production npm dependency audit reported zero advisories after the targeted fingerprint dependency override.
- Gitleaks 8.30.1 passed on a copy of the TeamFlow source and handoffs, with a synthetic positive and negative control. No Git history was available to scan.
- The Android native witness passed for empty-business setup, account enrollment, publication, a separate staff session, cold start, network loss/recovery and logout. [Screens and database evidence](RELEASE-EVIDENCE.md#android-workflow-witness)

The full-engine check ran using `node --env-file=.local/connection.env tools/restart-witness.ts .local/pgbin/package/native/bin`. PostgreSQL moved from PID 21508 to 19920. A new API listener and pool read shift `992741c3-757d-4589-a9bd-dfdc29438ca8`, revision 2, through the original staff session. Both draft and publish audit rows remained. The witness dropped its disposable test database afterward.

## TF-02 results on November 26, 2026

- Ten tests passed with the test files running sequentially. One parallel coverage run lost a worker under concurrent emulator and export work. The two-session test still issued overlapping requests on separate PostgreSQL connections.
- Coverage for included server and domain modules was 98.80% lines, 93.11% branches and 100% functions. Schedule branch coverage increased to 95.71%. The clock transition module reached 94.44% branches, below the 95% critical target. Statement, mobile UI and changed-code percentages remain unmeasured.
- The database tests asserted one open entry during overlap, wrong-role and wrong-location denial, stale close, skew, reversal, unpaired offline records and immutable supervisor acknowledgement. An isolated loopback relay closed the connection after commit, and retry recovered the exact original receipt.
- The Android timeclock witness confirmed a connected interval, an encrypted offline pair after force-stop and one scoped supervisor decision. [Native evidence](RELEASE-EVIDENCE.md#android-timeclock-witness)
- The cold physical restore recovered one open entry, one offline observation, the audit events and the exact replay receipt in 21,035 ms. The test stopped the dedicated empty QA cluster, copied it to a disposable directory, restored PostgreSQL 18.7 on loopback port 5754 and read it through a fresh API listener. This measures a small synthetic dataset. Reproduce with `node --env-file=.local/connection.env tools/restore-clock-witness.ts .local/pgbin/package/native/bin` when the TeamFlow cluster is idle.

The first concurrency run surfaced a retryable database contention response. Employee-scoped publication locking now orders competing visibility changes before updating the interval index. The exclusion constraint still enforces the database invariant. See [requirements traceability](REQUIREMENTS-TRACEABILITY.md) for remaining checks.


## TF-03 results on November 26, 2026

- The full sequential run passed 12 tests. Covered server and domain modules reached 99.06% lines, 93.21% branches and 100% functions. The 90% aggregate gates passed. Clock transitions (94.44%), timesheet transitions (94.74%) and timesheet-store branches (94.44%) remain below the 95% critical target. Schedule transitions (95.71%) and correction decisions (96.15%) passed that target.
- The PostgreSQL tests reject stale revisions, wrong-role, wrong-location and cross-business reads or writes. They verify pending observations and open time entries block submission, an independent supervisor decides a correction, and a superseded approved CSV replays unchanged after reapproval. Spring and fall DST intervals were measured at seven and nine elapsed hours.
- Application and content type checks, Biome lint and formatting, and the production dependency audit passed. See [native device records](RELEASE-EVIDENCE.md) for the distinction between development evidence and distribution gates.


## TF-04 results on November 27, 2026

- Fourteen tests passed under the original aggregate coverage gates. Measured server and domain coverage was 99.20% lines, 93.80% branches and 100% functions. Task transitions reached 96.08% branches, task routes 96.43% and task storage 100%. Clock transition, timesheet transition and timesheet storage branches remain below the 95% critical target. Mobile UI, statement and changed-code coverage are unmeasured.
- The task test exercises concurrent starts, version conflicts, authenticated replay after an API restart, location and tenant isolation, revocation, immutable prior reports, supervisor review and both due-time DST cases. A full coverage attempt lost a worker while the emulator and bundler were active. The isolated task run and later full runs passed.
- Android verified durable completion during disconnection, force-stop, reassignment, staff reconciliation and supervisor review. The original report and new assignment remained separate PostgreSQL records. [Native task evidence](RELEASE-EVIDENCE.md#android-task-witness)
- Typecheck, Biome lint and formatting, bundled content validation, the production dependency audit and the current source secret scan passed. Both platform Hermes bundles exported. [Release evidence](RELEASE-EVIDENCE.md)

## December 5, 2026 results: offline-to-export proof, review filter and connected identity

Details, commands and hashes are in the [release evidence](RELEASE-EVIDENCE.md#december-5-2026-connected-identity-and-the-offline-to-export-proof). Verified on Windows 11 with Node 24.15.0 and PostgreSQL 18.7 on loopback.

- `npm.cmd run coverage` passed **74 of 74** tests with 98.34% lines, 93.40% branches and 98.83% functions across the covered server and domain modules. The 90% gates passed. Mobile UI coverage, statement coverage and changed-line coverage are unmeasured.
- Offline-to-export: 2 online hours and 3 offline hours export as 5 approved hours across the November and March DST changes. Replaying the delayed punches with the same or a new key changes nothing. A different approver is required. A later pair creates revision 2 and leaves revision 1 and its CSV bytes intact. A revoked reviewer is refused on read, approval and replay. [offline-export test](../tests/offline-export.test.ts)
- Review filter: each state filter equals an independent SQL count, cursors are bound to their filter, and a mutation that ignores the filter fails the test. An approved week, its revisions, review row, audit trail and export bytes are identical after filtering. [review-filter test](../tests/review-filter.test.ts)
- Device outbox: a member's queued punches survive sign-out, and another member who signs in sees and submits none of them. The 50-record bound counts per member. A lost device key fails closed. [device-outbox test](../tests/device-outbox.test.ts)
- Connected identity: for each of the four providers, callback, cancellation, closed sign-up, replay, a code intercepted by another app, unprovisioned first sign-in, link code and expired session. Revocation and a lost site grant fail on read, approval and replay. [connected-signin](../tests/connected-signin.test.ts) · [federation-access](../tests/federation-access.test.ts) · [verifier](../tests/federation-verifier.test.ts)
- Database qualification: the check, its failure of each probe, the pooling-hazard scan, and migration 008 forward and back with unchanged records. [database-check](../tests/database-check.test.ts) · [migration-rollback](../tests/migration-rollback.test.ts)
- One defect found and fixed: the outbox bound counted the whole device, so a full queue from one member blocked the next. One test was flaky under load (a 1.5 s window) and now allows 15 s with the same assertion.
- Not run: any physical device, any real provider or Supabase project, any Neon database, and a new Android witness for the Timesheets filter or connected sign-in.
