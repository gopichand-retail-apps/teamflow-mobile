# Release evidence

For the latest verification, see [December 5, 2026: README screenshots, roster contract and replay attribution](#december-5-2026-readme-screenshots-roster-contract-and-replay-attribution), which follows [December 5, 2026: connected identity and the offline-to-export proof](#december-5-2026-connected-identity-and-the-offline-to-export-proof). The screenshots named in the earlier sections below (`staff-today`, `supervisor-publication`, `administrator-setup`, `clock-staff-online`, `clock-staff-offline`, `clock-supervisor-review`, `task-assigned`, `task-completion-reviewed`, `timesheet-approved` and `timesheet-export`) were replaced by the later recapture, so those links now show the recaptured screens. The earlier bytes are in Git history (`git show 8054e78:docs/evidence/<name>.png`). For the latest signed artifact and release gates, see the [V7 Android release rehearsal](#november-2930-2026-v7-android-release-rehearsal). Earlier development evidence follows. Review [commands](07-MOBILE-BUILD-AND-RELEASE.md) and the [device matrix](DEVICE-COMPATIBILITY.md) for platform boundaries.

## Build and install

Verified November 24, 2026, on Windows 11 Home. Toolchain was Node 24.15.0, npm 11.12.1, JDK 17.0.19, Gradle 9.4.1, SDK 37, NDK 27.1.12297006, CMake 3.31.6, React Native 0.88.1, Expo 58.0.26 and PostgreSQL 18.7.

- The November 24 TF-01 APK measured 72,393,725 bytes and SHA-256 `b684f075f802decbd9f50974c39eded51861bc89745d536062aa8e4911f7dcb1`. See below for the current artifact.
- `aapt dump badging` confirmed `com.localportfolio.teamflow.dev`, version name 0.1.0, version code 1, min SDK 24, target SDK 36 and x86_64.
- `apksigner verify --verbose --print-certs` passed v2 verification for the Android Debug certificate. Certificate SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`.
- Packaged Android manifest includes disabled automatic backup and SecureStore extraction-rule declarations. Cleartext is present in the development APK for local use.
- `adb -s emulator-5586 install -r` installed the APK on the dedicated `TeamFlow_API35` AVD. This is Android 15 x86_64, 1080×2400 physical pixels, 420 dpi.
- Windows exported both Android and iOS Hermes bundles from the final source with `expo export --platform android --platform ios`. iOS native build, signing and runtime need Mac/Xcode.

The initial build hit Windows long object paths. The verified build uses the Gradle init script to select CMake 3.31.6 and a shorter project-local staging directory. Owner-controlled release signing, deterministic clean-build comparison, a signed upgrade and physical-device testing are pending.

## Android workflow witness

```powershell
node --env-file=.local/connection.env tools/android-witness.ts emulator-5586
```

The runner started from a disposable, empty PostgreSQL database and issued a setup code with the local owner command. In the native client the administrator created the synthetic business and first location and issued staff and supervisor enrollment codes. Both team members enrolled through the native form and reached their respective landing screens. On the Android client, the supervisor signed in, created a 22:00–06:00 shift at the Test Floor, reviewed the eight-hour preview, saved the draft, published it and used Android Back to return to the agenda. Staff signed in to a separate session, saw revision 2 in Today, and saw the same revision after force-stop and relaunch.

Removing the emulator's API mapping hid the protected view. Restoring the mapping and tapping **Try again** recovered the shift. Signing out returned to the entry screen. The final SQL check found one shift (fixture ID `57d74521-6740-412f-ad43-e5ca78127dfd`), visible revision 2, and the corresponding draft and publish audit events. The runner removed the disposable database.

[Administrator setup](evidence/administrator-setup.png) · [Supervisor publication](evidence/supervisor-publication.png) · [Staff Today](evidence/staff-today.png)

Metro occasionally reported a development-manifest asset timeout during emulator launch. The native workflow ran through completion, and the standalone bundle exports succeeded. Screen readers and physical hardware remain pending. The later timeclock witness includes a compact dark-mode check. Palette contrast calculations are recorded separately. The images show the smoke-test build before the final control-outline color adjustment.


## Android timeclock witness

November 26, 2026. The current x86_64 [development APK](../android/app/build/outputs/apk/debug/app-debug.apk) is 74,196,155 bytes, with SHA-256 `cf5ba64633b7f558c7b10f7ff4f80e59ff0cde2ab047e651ba6aac4b5aa37e0d`. The Android Debug certificate is unchanged and APK v2 signature verification passed.

```powershell
node --env-file=.local/connection.env tools/android-clock-witness.ts emulator-5586
```

The app confirmed one online interval from clock-in to clock-out. With the loopback API unavailable, two dependent punches were stored as encrypted device observations. The Android process was force-stopped. After reauthentication and reconnect, the same pair appeared for review. The supervisor added an independent, reasoned acknowledgement. The isolated database contained one closed interval, two linked observations and one decision.

A TF-01 regression on the same build completed setup, enrollment, publication, staff cold launch and reconnect. The resulting shift was `20ac7296-cf34-436b-add9-9ee6cb4167fc`, revision 2, with both audit rows.

The clock-in action opened its confirmation on the same AVD at 320 dp and 200% text scaling in dark mode. The witness dismissed the dialog and verified the dark background before returning the AVD to its original settings.

[Confirmed clock](evidence/clock-staff-online.png) · [Offline queue](evidence/clock-staff-offline.png) · [Supervisor review](evidence/clock-supervisor-review.png) · [Compact dark clock](evidence/clock-dark-large-text.png)


## Android timesheet witness

```powershell
node --env-file=.local/connection.env tools/android-timesheet-witness.ts emulator-5586
```

The app submitted an eight-hour week starting November 16, 2026. A separate supervisor approved it and the administrator opened the approved CSV. PostgreSQL recorded one submission, one approval and one export of revision 1. The interval and accounts were synthetic.

[Staff submission](evidence/timesheet-submitted.png) · [Supervisor approval](evidence/timesheet-approved.png) · [Administrator export](evidence/timesheet-export.png)


## Android task witness

November 27, 2026. The existing Android development APK loaded the updated React Native source from Metro. The witness used a disposable PostgreSQL fixture and the dedicated Android 15 emulator.

```powershell
node --env-file=.local/connection.env tools/android-task-witness.ts emulator-5586
```

The supervisor created an assignment on Android. The first staff member started it, entered a completion note and saved it while the API connection was down. The process was force-stopped. A separate authorized supervisor API session reassigned the task before the device reconnected. After reauthentication, the original staff member saw the preserved report awaiting review. The supervisor recorded a reason on Android. The second staff member signed in and saw the assignment at revision 3.

SQL confirmed three task revisions, one report, one review and five task audit events. The new assignee's task remained assigned. The runner dropped its fixture database. The same source successfully exported Android and iOS Hermes bundles to `.local/bundles-tasks`. iOS runtime and release build validation remain pending.

[Assigned task](evidence/task-assigned.png) · [Offline completion](evidence/task-completion-pending.png) · [Staff reconciliation](evidence/task-completion-reconciliation.png) · [Supervisor review](evidence/task-completion-reviewed.png)

## November 28, 2026 production preparation

### Local verification

Base revision `0d1d4c8e9b54b19f114d8197a5f6252d6aa3ecab` on branch `teamflow/offline-time-reconciliation` with the current working-tree changes. `git pull --ff-only origin main` was already current. The existing README modification and override file were preserved.

Windows 11 Home build 26300, Node 24.15.0, npm 11.12.1 and PostgreSQL 18.7. The test API bound ephemeral loopback ports and used disposable `teamflow_test_*` databases on 127.0.0.1:5753. Tests used synthetic staff and supervisors under the actual restricted PostgreSQL app role. The test suites applied [migration 006](../migrations/006_offline_reconciliation.sql) to both empty and seeded v5 test databases. The persistent local database was outside the test scope.

| Check | Command | Result |
| --- | --- | --- |
| Original approval defect | `node --env-file=.local/connection.env --test --test-name-pattern='legacy acknowledgement' tests/timesheets.test.ts` | Reproduced on the original implementation with the regression in place. Approval returned HTTP 200 with 7,200,000 ms despite the unresolved capture. The v5 upgrade regression now lives in `tests/offline-timesheet.test.ts`. |
| Original upcoming-shift defect | `node --env-file=.local/connection.env --test --test-name-pattern='thirty canceled' tests/workforce.test.ts` | Reproduced. The first agenda page held 30 canceled shifts and required another page. The new scoped route was absent at baseline. The regression now lives in `tests/next-shift.test.ts`. |
| Full server and domain checks | `npm.cmd run coverage` | 20 passed. Lines 99.20%, branches 93.44%, functions 100%. The Node report did not measure statements, changed-line coverage, or mobile UI coverage. The configured 90% gates passed. Critical module branch targets remain open for clock observations (94.20%), clock storage (86.21%), timeclock (94.44%), timesheet storage (94.44%), timesheet routes (87.18%) and timesheet transitions (93.62%). |
| Source and content | `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`, `npm.cmd run check:content` | Passed. |
| Dependency advisories | `npm.cmd audit --omit=dev --json` and `npm.cmd audit --json` | Both returned zero registry advisories. |
| Secret scan | Gitleaks 8.30.1 `dir --redact=100 --no-banner <scan-directory>` and `git --redact=100 --no-banner --log-opts=--all .` | The temporary scan directory contained files listed by `git ls-files --cached --others --exclude-standard`. Positive and negative synthetic controls behaved as expected. Zero findings in the copied source and available Git history. Git-ignored material was outside the source scan. |

The reconciliation test seeded one authoritative 7,200,000 ms interval and delivered 10,800,000 ms in two offline captures through the normal API. An injected failure during receipt insertion rolled back both decisions, the proposed interval, the audit and the superseding revision. Two supervisors competed for acceptance, the relay dropped the HTTP reply after the server responded, and a fresh server and database pool replayed the receipt. In a second race, one approval committed. After another server and pool restart, the approved total was 18,000,000 ms across two intervals. PostgreSQL remained running throughout the API restarts. A separate case excluded both captures with the recorded reason and approved 7,200,000 ms. Tests also checked self-review denial, cross-site denial, overlap, reversed timestamps, v5 receipt compatibility, late acceptance after approval and a pair crossing a store-local week boundary.

The upcoming-shift tests used 30 canceled publications followed by a visible shift, a coworker at the same store and a supervisor at a different store. A fixed-clock PostgreSQL test used Chicago and Phoenix stores, an overnight shift, the repeated fall DST hour, the exact end instant and each store's local 14-day cutoff. [Current API contracts](04-DATA-AND-API-CONTRACTS.md)

### Android and iOS

`app.json` and the generated `android/app/build.gradle` declare `com.localportfolio.teamflow.dev`, version code 1 and version name 0.1.0. The native release build type selects `signingConfigs.debug`. The development client currently has a loopback API origin and guards requests with `__DEV__`. A release endpoint profile and a permanent ID need owner approval.

`Get-FileHash android/app/build/outputs/apk/debug/app-debug.apk -Algorithm SHA256`, `aapt.exe dump badging` and `apksigner.bat verify --verbose --print-certs` inspected the existing development APK using Android build tools 36.0.0. The APK SHA-256 is `cf5ba64633b7f558c7b10f7ff4f80e59ff0cde2ab047e651ba6aac4b5aa37e0d`. Debug certificate SHA-256 is `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`. The APK passed v2 signature verification and reports min SDK 24, target SDK 36 and x86_64. Its permissions include internet, local network, network state, multicast state, vibrate, system alert window, biometric and fingerprint, and the app's non-exported receiver permission. The signed release manifest and SDK inventory still need artifact-level review. [Play target API](https://support.google.com/googleplay/android-developer/answer/11926878) · [16 KB verification](https://developer.android.com/guide/practices/page-sizes)

The native reconciliation witness did not complete on the dedicated Android 15 `TeamFlow_API35` read-only AVD at `emulator-5596`. `adb -s emulator-5596 install -r android/app/build/outputs/apk/debug/app-debug.apk` succeeded, and the development client loaded the Android source from loopback Metro. `node --env-file=.local/connection.env tools/android-clock-witness.ts emulator-5596` was attempted with `EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1` for Metro and, on the isolated rerun, `ADB_SERVER_SOCKET=tcp:127.0.0.1:5045` for ADB. Early attempts saw partial sign-in input or lost ADB transport. One checked-input retry completed sign-in. Subsequent relaunch attempts hit Android process and System UI startup failures. The new native acceptance and Today UI await a healthy emulator or authorized physical device.

The current source passed `expo export --platform android --platform ios --max-workers 2 --output-dir .local/bundles-reconciliation` with `EXPO_OFFLINE=1` and `EXPO_NO_TELEMETRY=1`. The Hermes exports are JavaScript build artifacts. `Get-ChildItem .local/bundles-reconciliation -Recurse -Filter *.hbc | Get-FileHash -Algorithm SHA256` recorded Android `15a766d0401db0a435a542e0bfe7f04aae25255d1d2d450229959021b2cccd9c` and iOS `b08bffc8ceb2ca53f220be30fbe7c71613caee04b38f6be1afcb98d4c8b0d8ef`.

### Hosted, Play and production gates

| Gate | Status and owner |
| --- | --- |
| Hosted synthetic pilot | Repository-only preparation. The owner and pilot operator still need to approve provider eligibility and actual account headroom, region, identity and data handling. The operator must qualify HTTPS, transaction pinning, locks, RLS, cold wake, lost replies, quota failure, recovery and role revocation on a physical Android device. [Pilot manifest and rollout](INFRASTRUCTURE-AND-COST.md#proposed-synthetic-hosted-pilot) |
| Play test track | Skipped. The release owner must approve the permanent Android ID, next version code and protected upload key. Verify the signed ARM64 AAB, both signer identities, permissions, bundled SDKs, applicable 16 KB alignment, and fresh install and upgrade from the intended track. Configure accurate listing and privacy/support materials. Where applicable, closed testing requires 12 continuously opted-in testers for 14 days before applying for production access. [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756) · [Closed testing eligibility](https://support.google.com/googleplay/android-developer/answer/14151465) |
| Physical devices and production | Skipped. Android hardware, TalkBack, signed upgrade, iOS native build and device behavior, production access and distribution remain open. The operating owner must approve employee notice, corrections and appeal, access, retention, recovery objectives and support ownership before using real staff records. |


## November 29, 2026 V6 local remediation

The working tree is on branch `teamflow/pending-work-and-review-pagination` at reviewed base `a85519f88ea5416c4fb0f3db025bd1eb84f96db6`, with fetched main `0d1d4c8e9b54b19f114d8197a5f6252d6aa3ecab` in its ancestry. The branch was clean at intake. `git pull --ff-only origin main` was already current. The universal rules verified against the owner copy were 69,680 bytes with SHA-256 `ed3442d9bb56d176ccfb916477bd26950a78598ebdbbe1f8f6766be984136643`. The approved V3 specification was 60,338 bytes with SHA-256 `f59a118e30e603cd6a9aa7afada0d878d879ac7c7a064f026a50c621eb6b462d`.

Local verification used Windows 11 Home build 26300, Node 24.15.0, npm 11.12.1, and PostgreSQL 18.7. Test servers used ephemeral loopback ports and fresh `teamflow_test_*` databases with the restricted application role. The retained local development database was outside the test fixture.

| Finding | Before | Change and observed result |
| --- | --- | --- |
| TF1 supervisor task create | A remounted editor generated a new key for the same payload. The server accepted the new key as a separate task. | Android reopened the editor after the relay dropped the committed response and the process stopped. It showed the pending input, let the supervisor replay it, and showed the confirmed original. A fresh identical submission succeeded. The separate PostgreSQL regression asserted one task, one initial version and one creation audit before the intentional repeat. The original receipt was unchanged after API restart. Wrong-role access, another supervisor without the site grant, a revoked site grant, modified input and an expired receipt were denied without a new task. |
| TF2 staff handover | Sign-out deleted the clock and task outboxes in separate operations. The account screen gave no counts or route to either queue. | Account shows both counts and links to their sync screens. Sign-out only clears the protected session. Clock records and task completions remain encrypted for their originating member. The Android witness queued one clock record and one completion. Cancelling sign-out preserved both. The relay committed logout and withheld its reply, then the app was force-stopped. The second account saw zero records. The original account saw both records after signing in again and after a separately expired session. Reconnecting yielded one submitted clock observation and one completed task in PostgreSQL, with both device counts back to zero. A native SecureStore deletion fault was not injected. |
| TF3 timesheet and correction history | The legacy route returned only 30 weeks and embedded only 20 corrections. The oldest week was absent in a 65-period fixture. | Scoped continuations returned 65 eligible IDs exactly once across pages of 30, 30 and 5. The test interrupted the page-two query and the TanStack observer retained page one and retried the same cursor. A newer week appeared on refresh without shifting the saved continuation. After grant addition or removal, and when another supervisor reused the cursor, the server required a fresh first page. An independent reviewer returned the 21st correction. The admin still read only approved revisions, saw no corrections and exported the same 3,600,000 ms for the fixture week. On the Android emulator the reviewer opened the oldest week, December 25, 2023, after two continuations and saw correction 21 after selecting **Load more corrections**. |

| Check | Command | Result |
| --- | --- | --- |
| Baseline and focused history | `node --env-file=.local/connection.env --test tests/review-pagination.test.ts` | Baseline failed when requesting the absent page route after confirming the legacy cutoff. Updated fixture passed from a populated v6 database. Applying migration 007 preserved the original array response and records. |
| Task recovery | `node --env-file=.local/connection.env --test tests/task-create-recovery.test.ts` | Passed on real PostgreSQL. The synthetic relay closed its connection after task creation committed. One original intent and one deliberate repeat yielded two assignments, two initial versions and two creation audit records. |
| Full checks | `npm.cmd run coverage` | 22 passed. Coverage gates passed at 99.16% lines, 93.71% branches and 100% functions. New page helper 100% across those metrics. The timesheet route file measured 89.58% branches and task service 94.12%. Statement coverage, changed-line coverage and React Native coverage were outside the configured report. The run included v5 clock reconciliation, revision, independent review and CSV regressions. |
| Static checks | `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`, `npm.cmd run check:content`, `git diff --check` | Passed. |
| Package and secret scans | `npm.cmd audit --omit=dev --json`, `npm.cmd audit --json` and Gitleaks 8.30.1 `dir --redact=100 --no-banner <scan-directory>` and `git --redact=100 --no-banner --log-opts=--all .` | Both audit modes reported zero advisories. The tracked plus unignored source scan and available commit history reported zero findings. Synthetic positive and negative scan controls passed. |
| Mobile bundle exports | `expo export --platform android --platform ios --max-workers 2 --output-dir .local/bundles-v6-delivery` with `EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1` | Passed. Android Hermes SHA-256 `ca7a30555ffdd434c49e74f98118c5c5bee9ea5a2788c6e245760b305b0eba43`. iOS Hermes SHA-256 `f7bb82df5f661567d0de4dfeee23dbdd01710633310a4e13cca813628b287412`. |

The Android 15 TeamFlow_API35 read-only emulator at `emulator-5602` used the existing x86_64 development APK and the new JavaScript from local Metro. APK SHA-256 `cf5ba64633b7f558c7b10f7ff4f80e59ff0cde2ab047e651ba6aac4b5aa37e0d`. The package remains `com.localportfolio.teamflow.dev` with the Android Debug certificate documented above. The signed manifest reports x86_64, target SDK 36, version code 1, disabled automatic backup and both backup-rule declarations. `aapt.exe dump badging`, `aapt.exe dump xmltree`, and `apksigner.bat verify --print-certs` ran against the development artifact. Signed AAB, physical-device and iOS native verification remain pending.

The witness used `adb -s emulator-5602 install -r android/app/build/outputs/apk/debug/app-debug.apk` and a read-only TeamFlow AVD with Metro on loopback port 5752. The combined task and handover run passed using `node --env-file=.local/connection.env tools/android-handover-witness.ts emulator-5602`. The paging fixture used `node --env-file=.local/connection.env .local/paging-witness.ts` and exercised the normal Timesheets screen against 65 synthetic weeks and 21 corrections. The combined witness recorded two task IDs, two initial versions, two creation audit entries, one completed task and one clock observation. The first and replay requests used the same UUID. The deliberate repeat used a different UUID. The isolated staff run also passed using `node --env-file=.local/connection.env tools/android-handover-witness.ts emulator-5602 staff`.

Other consumers of `useCommand` were traced. New shift drafts and new correction proposals also mint server-generated record IDs and can lose the transient key after remount. Setup location creation has a database uniqueness check. Enrollment code issuance reuses a code while the editor stays mounted. A remount can issue another valid code, with the first unused code expiring after 15 minutes. That credential flow warrants separate handling from an ordinary task draft. Period submission has a natural week key and expected revision. The remaining transition commands have version or existing-record constraints. The shift-draft, correction-proposal and enrollment-code cases were source-traced only.

Migration 007 adds indexes only. The previous mobile client can keep reading the same array and detail contracts after the server update. The API's previous exact-version health check expects schema v6. A rollback to that binary needs an authorized schema rollback of migration 007 or a compatible forward build. No shared migration was applied.

### Changed files

| Area | Files |
| --- | --- |
| Task recovery | [server/tasks.ts](../server/tasks.ts), [src/data/task-create.ts](../src/data/task-create.ts), [src/features/tasks/create-recovery.tsx](../src/features/tasks/create-recovery.tsx), [src/features/tasks/editor.tsx](../src/features/tasks/editor.tsx) |
| Staff handover | [src/App.tsx](../src/App.tsx), [src/data/clock-outbox.ts](../src/data/clock-outbox.ts), [src/data/session.tsx](../src/data/session.tsx), [src/data/task-sync.ts](../src/data/task-sync.ts), [src/features/account.tsx](../src/features/account.tsx), [src/features/clock/clock-card.tsx](../src/features/clock/clock-card.tsx), [src/features/tasks/data.tsx](../src/features/tasks/data.tsx), [src/features/tasks/list.tsx](../src/features/tasks/list.tsx) |
| Review history | [migrations/007_timesheet_pages.sql](../migrations/007_timesheet_pages.sql), [server/migrate.ts](../server/migrate.ts), [server/timesheet-pages.ts](../server/timesheet-pages.ts), [server/timesheet-routes.ts](../server/timesheet-routes.ts), [server/timesheet-store.ts](../server/timesheet-store.ts), [src/domain/timesheets.ts](../src/domain/timesheets.ts), [src/features/timesheets/detail.tsx](../src/features/timesheets/detail.tsx), [src/features/timesheets/list.tsx](../src/features/timesheets/list.tsx), [src/features/timesheets/pages.ts](../src/features/timesheets/pages.ts) |
| Shared content | [public/teamflow.model.json](../public/teamflow.model.json) |
| Regression and Android witnesses | [tests/review-pagination.test.ts](../tests/review-pagination.test.ts), [tests/task-create-recovery.test.ts](../tests/task-create-recovery.test.ts), [tools/android-handover-witness.py](../tools/android-handover-witness.py), [tools/android-handover-witness.ts](../tools/android-handover-witness.ts), [tools/android-task-witness.py](../tools/android-task-witness.py) |
| Documentation | [docs/03-ARCHITECTURE.md](03-ARCHITECTURE.md), [docs/05-SECURITY-AND-PERMISSIONS.md](05-SECURITY-AND-PERMISSIONS.md), [docs/RELEASE-EVIDENCE.md](RELEASE-EVIDENCE.md) |

| Release boundary | Status |
| --- | --- |
| Hosted synthetic staging | Pending owner approval of hosting, actual quotas, HTTPS identity and an isolated recovery rehearsal. Incremental spend for this local work was $0. |
| Play test track | Pending owner approval of the permanent package ID, upload-key custody and signed ARM64 bundle, followed by intended-track hardware install and upgrade. |
| Production | Pending operator approval of employee-device retention and handover, recovery and support ownership, physical-device and iOS checks, and store approval. |

## November 29–30, 2026 V7 Android release rehearsal

Work stayed on `teamflow/pending-work-and-review-pagination` at base `a85519f88ea5416c4fb0f3db025bd1eb84f96db6`. `git fetch origin --prune`, `git pull --ff-only origin main` and `git merge-base --is-ancestor origin/main HEAD` confirmed main `0d1d4c8e9b54b19f114d8197a5f6252d6aa3ecab` was incorporated. A separate Git index retained the incoming V6 tree `55ba1d5185442c48e0bcfdc15d436b968e4c03bf` and its untracked migration and tests in `.local/v7-baseline/teamflow-v6-source.zip` (SHA-256 `bedbcb3c87385892b2436cc95b78bbcb088afe6ff9055069394d9de23d0fee46`). The working branch contains V6 and V7 local changes.

### Local API, data and recovery

Windows build 26300, Node 24.15.0, npm 11.12.1 and PostgreSQL 18.7. The API tests used disposable databases on `127.0.0.1:5753`; the release rehearsal used a separate TLS cluster on `127.0.0.1:5757` and HTTPS API on port 5758. The certificate and Android signer are disposable. The release scripts and profile are documented in [deployment](INFRASTRUCTURE-AND-COST.md#v7-node-https-deployment-rehearsal).

| Check | Current observation |
| --- | --- |
| Baseline failure | Ran the prior mobile API function with `__DEV__ = false`. It returned `NETWORK` with status 0 before reaching fetch. |
| Release PostgreSQL | `node --env-file=.local/v7-private/release.env tools/release-db-witness.ts` with the local CA loaded through `NODE_EXTRA_CA_CERTS` passed. PostgreSQL reported TLS enabled, the restricted role was denied DDL, and the existing v6 staff and supervisor accounts survived migration 007. Two overlapping PostgreSQL sessions saw their own scope and both returned to empty scope after commit or rollback. Duplicate requests produced one task, one initial version and one assignment audit. Site-grant removal denied replay and expired sessions returned 401. The initial attempt timed out opening a TLS connection under concurrent load. |
| Release entry point | `node --env-file=.local/v7-private/release.env server/main.ts --release` returned 200 from `/healthz`, 404 from disabled bootstrap and 400 for a mismatched Host over verified TLS. An Expo production config invocation without the required origin failed before native generation. |
| Focused and full regressions | `node --env-file=.local/connection.env --test --test-concurrency=1 tests/review-pagination.test.ts tests/task-create-recovery.test.ts tests/release-config.test.ts` passed 4 of 4. Initial wide runs encountered local PostgreSQL connection and statement timeouts. The rerun of `npm.cmd run coverage` passed 24 of 24 with 98.01% lines, 91.87% branches and 99.45% functions. It included immutable clock reconciliation, independent review, exact 18,000,000 ms approval, reply loss and restart, week 65, correction 21 and approved CSV. The separate release TLS witness is outside those coverage totals. |
| Static checks | `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`, `npm.cmd run check:content` and `git diff --check` passed. Both npm registry audits reported zero advisories. Gitleaks 8.30.1 reported zero findings in the archived review source and all three available commits. Ignored private runtime files were outside the scan. |
| Encrypted recovery | Stopped only the disposable TLS PostgreSQL cluster, wrote an AES-256-GCM authenticated cold archive, then restarted the source cluster. Backup plus restart took 7.98 seconds. Authenticated restore into a separate data directory and TLS PostgreSQL on port 5759 took 12.77 seconds. Ordered data fingerprints matched four memberships, one task, one task version, four receipts and nine audit events. Health and staff sign-in succeeded against the restored copy. Verification took 2.48 seconds, for about 15.25 seconds from restore start through those checks and zero lost fixture records. This is a Windows cold-copy witness using a dedicated cluster. The hosted operator must rehearse the selected provider’s logical or managed backup procedure at representative size. |

### Android build input

The signed build inputs are preserved as Git tree `5f0a5ebc9849d7e15aebc849455e67647b8b4880` in `.local/v7-build/teamflow-rehearsal-v2-source.zip`. Archive SHA-256 is `f0dc5972a8eef14e495bb3363161bc038a6c7cb17afecfafa69a88fde017e298`. The archive includes V6 and V7 application source, tests and lockfile. The working checkout contains later evidence, harness and formatting changes.

Windows build inputs are JDK 21.0.11, Gradle 9.4.1, build-tools 37.0.0, compile API 37, target API 36, minimum API 24, NDK 27.1.12297006 and CMake 3.31.6. The public rehearsal settings select `com.localportfolio.teamflow.rehearsal`, version name 0.1.0, version code 2, and `https://10.0.2.2:5756`. The additional x86_64 ABI exercises the same release profile on the Windows-hosted emulator. Production generation uses ARM64. [Play target API](https://support.google.com/googleplay/android-developer/answer/11926878) · [Android page sizes](https://developer.android.com/guide/practices/page-sizes)

The first native checkout on a substituted drive failed because React Native codegen received paths on different drive roots. On a short physical path, release lint required an explicit `includeSubdomains="false"` for the exact rehearsal host. The generator now sets it. The native retry used `gradlew.bat --console=plain --no-daemon --offline --max-workers=2 -I ../tools/windows-cmake.init.gradle :app:bundleRelease`. The original generated development tree uses the local release guard and retains debug installation.

### Android artifact validation

| Check | Result |
| --- | --- |
| Signed AAB | `.local/v7-build/teamflow-rehearsal-v2.aab`, 32,453,513 bytes. SHA-256 `698df89e0e5eeef15f94e70363f558f40658fcef99851418b3ec064d3a31cbf4`. Release Gradle including vital lint and signing completed. Bundletool 1.18.3 validated the bundle. |
| Identity and signer | `com.localportfolio.teamflow.rehearsal`, version 0.1.0 code 2, minimum API 24 and target API 36. The isolated test certificate SHA-256 is `6d15375e541c676beff0efd2fca683980ca05ccfa4270be5984cbb22868d217d`. Jarsigner verified the archive with warnings for the disposable certificate and stream verification. Play upload and app-signing certificates remain owner-controlled. |
| Native payload | `python tools/verify-android-bundle.py <bundle> --allow-x86-rehearsal` found embedded Hermes bytecode and checked every ELF load segment. All 20 ARM64 and 20 x86_64 libraries passed 16 KB alignment. Bundletool reported `PAGE_ALIGNMENT_16K`. |
| Signed universal APK | Bundletool generated the test APK from the AAB. `zipalign -c -P 16 4` and `apksigner verify --print-certs` passed. The certificate matched the rehearsal bundle. APK SHA-256 `cfb0c8ad4e7922b800a48e54666f4da759fbeca16c1b9fc81e09dc2cf5610fc5`. |
| Merged manifest and dependencies | Internet, vibration, biometric and fingerprint permissions, plus the app’s non-exported receiver permission. The manifest disables cleartext and automatic backup and references the backup and transfer rules. Native module inventory includes React Native 0.88.1 and Hermes, Expo 58 modules for SQLite, SecureStore, Crypto, assets, splash and system UI, plus screens and safe-area support. The generated release module list excludes Expo’s development launcher, client and menu. |

The signed APK installed fresh on the dedicated `TeamFlow_V7_16K` Android 16 x86_64 emulator. `adb shell getconf PAGE_SIZE` returned 16,384. The bundle launched with no Metro process and no ADB reverse rules. Android’s System UI displayed an unresponsive dialog on the initial run. After dismissing it, a direct release listener observed TLS 1.3 and HTTP 200 from sign-in, current membership, schedule and sign-out. The first rerun using the fixture relay committed a task and reached the app’s pending-confirmation view after the response was withheld. The Python control client then rejected the disposable certificate because it lacked an Authority Key Identifier. The fixture control path now uses a separate loopback-only test listener. The device continues to use certificate-validated HTTPS.

The signed upgrade APK `.local/v7-build/teamflow-rehearsal-v3-upgrade.apk` reports the same package and signer with version code 3. Its SHA-256 is `6c24439d7565f9e55b88d6e8ebdeb7878aa3aadcfc2f27a9102427b7a9e252ff`. The upgrade used the rebuilt release APK after Expo resolved code 3 and the matching generated Gradle version settings were applied. APK signature and 16 KB ZIP alignment passed.

The resumed native witness recovered the committed task after a force-stop. It verified one task, one initial version and one assignment audit before the deliberate repeat. The same device then installed version code 3 over version code 2 with `adb install -r`. Relaunch restored the original staff session and showed both offline punches and the pending task completion.

`node --env-file=.local/v7-private/release.env tools/android-handover-witness.ts emulator-5612` completed in rehearsal mode with the signed update APK and test CA. Staff saw the published shift, queued both punches and saved one task completion. Canceling sign-out preserved pending work. After the logout reply was lost, a second staff account saw zero pending records. The originating account recovered its work after a fresh API and PostgreSQL pool, session expiry and sign-in. It synced and the supervisor independently accepted the pair using the original captured instants. PostgreSQL had two deliberate task creations with two initial versions and two assignment audits, one completed task, two observations, one closed interval and two linked acceptance decisions.

### Current rehearsal bundle

Version code 4 scopes the synthetic notice to local, rehearsal and staging profiles. Production omits the notice and uses the business setup wording. The package, API origin and rehearsal signer are unchanged. The version 4 [build guide](07-MOBILE-BUILD-AND-RELEASE.md#android-release-profiles) gives the required input settings.

| Item | Version 4 result |
| --- | --- |
| Source | Git tree `b970bdb0a17c2fa3e64b9206a74189e983d5db22`, `.local/v7-build/teamflow-rehearsal-v4-source.zip`, SHA-256 `40208181c4773e9aa0982ef116ba348b314359bc8ce0839f2d32985faa121266`. The isolated build used the frozen dependency install and regenerated bundle with the version 4 Expo inputs and matching Gradle version settings. |
| Bundle | `.local/v7-build/teamflow-rehearsal-v4.aab`, 32,453,847 bytes, SHA-256 `8af22046a1830a13fbfa68c16feceae16403ba4927b672706c330d9329b13123`. Bundletool and Jarsigner verified it. Package `com.localportfolio.teamflow.rehearsal`, version 0.1.0 code 4, target API 36. |
| Installed APK | `.local/v7-build/teamflow-rehearsal-v4.apk`, SHA-256 `44d1d0e33d5a85725ae2e2c0c128ade2a6695036b519432d974887dbf736f904`. The APK passed signature and 16 KB ZIP alignment, and installed over code 3. Both artifacts have the same rehearsal certificate. All 40 native libraries again passed the ELF check. |
| Missing signing inputs | `gradlew.bat --console=plain --no-daemon --offline --max-workers=1 :app:verifyTeamflowRelease` failed with the expected diagnostic, `Provide a protected TeamFlow upload keystore and signing inputs`, with a valid rehearsal config and the signing variables unset. |

The version 4 Android paging run used the installed signed APK, the dedicated 16 KB AVD, a fresh synthetic PostgreSQL fixture and a certificate-validated release HTTPS path. `node --env-file=.local/v7-private/release.env .local/v7-paging-witness.ts` seeded 65 authorized timesheets and 21 corrections. The supervisor opened the oldest week, December 25, 2023, after two continuations and opened correction 21 in the active timesheet. The approved CSV from the same fixture carried the exact 3,600,000 ms stored interval. The command output is in `.local/v7-build/android-v7-paging.log`.

With `adb -s emulator-5612 shell settings put system font_scale 2.0`, the signed app opened the agenda and reached the pageable Timesheets list. With TalkBack bound, Android reported accessibility focus in the TeamFlow window. The UI hierarchy exposed labeled Timesheets and Clock review buttons at that scale. Spoken output and an end-to-end TalkBack walkthrough remain device checks.

| Open release gate | Owner and remaining evidence |
| --- | --- |
| Hosted staging | Operator approves an eligible zero-incremental-cost environment and actual available quotas. Rehearse provider backup, expiry and grant loss on the hosted service. Verify login and sync from an ordinary network. |
| Play test track | Release owner confirms permanent ID, Play record, version history, upload-key custody and both certificate fingerprints. Verify intended-track ARM64 installation and upgrade, TalkBack, signed-device permissions and the release workflow. |
| Play publication | Operator approves support ownership, retention, deletion-request route and public privacy and support URLs. Complete Data safety, reviewer access and account-specific testing in Play Console. No Play track or production publication has been run. |

## December 5, 2026: connected identity and the offline-to-export proof

**Scope.** One retail task proved end to end (an offline observation to an approved weekly export), a new review-state filter that cannot change an approved week, a connected sign-in profile (Supabase Auth issuer, four providers, explicit link), and database qualification for Neon. **Everything here ran against synthetic data on loopback. No cloud resource, provider account or real device was used.** [Handoff and gap table](10-PROGRESS-AND-HANDOFF.md#december-5-2026-intake-connected-identity-and-the-offline-to-export-proof)

### Revision, inputs and environment

| Item | Value |
| --- | --- |
| Branch and base | `teamflow/connected-identity-and-offline-export` at reviewed commit `88a914e084840065b395e5b799a914eff813bfce`, started from `teamflow/pending-work-and-review-pagination`. `git fetch origin --prune` found `origin/main` at `0d1d4c8`, already an ancestor, so nothing was merged. |
| Working tree | **Uncommitted.** 37 tracked files modified and 30 untracked files added, counting these documents. `git diff --shortstat` reported 1,466 insertions and 137 deletions for tracked files. Nothing was committed, pushed, deployed or provisioned. |
| Universal standard | Owner copy v2.6.3, 71,706 bytes, SHA-256 `c328b3eca16ca6957755c638aacdf9b9278d52eb2e7eeccd9965fe111375cceb`. The repository copy is v2.6.2 and was not edited. |
| Machine | Windows 11 Home 10.0.26300, Node 24.15.0, npm 11.12.1, PostgreSQL 18.7 on `127.0.0.1:5753` (disposable `teamflow_test_*` databases and a dedicated local cluster) and a separate TLS rehearsal cluster on `127.0.0.1:5757` |
| Ports | 5751 (API), 5752 (Metro), 5753 (PostgreSQL), 5757 (rehearsal TLS) and 5758 (rehearsal API) were probed with `node tools/probe-port.mjs` before use. Only services started for this work were stopped. |
| Dataset | Synthetic businesses, locations and people created by the tests. The rehearsal data were the existing v7 rehearsal fixture (24 tables, 185 rows). The persistent development database was empty before and after. |

### Commands and outcomes

| Check | Command | Result |
| --- | --- | --- |
| Static | `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`, `npm.cmd run check:content` | All passed (exit 0) |
| Full tests and coverage | `npm.cmd run coverage` (equals `node --env-file-if-exists=.local/connection.env --test --test-concurrency=1 --experimental-test-coverage ... --test-coverage-lines=90 --test-coverage-branches=90 --test-coverage-functions=90 tests/*.test.ts`) | **74 passed, 0 failed, 0 skipped**, 81.1 s. Covered server and domain files: **98.34% lines, 93.40% branches, 98.83% functions**. Gates (90%) passed. Mobile UI, statement and changed-line coverage are not measured by this report. |
| Offline-to-export proof | `node --env-file=.local/connection.env --test --test-concurrency=1 tests/offline-export.test.ts` | Passed (part of the 74) |
| Review filter | `... tests/review-filter.test.ts` | Passed (part of the 74) |
| Device outbox | `... tests/device-outbox.test.ts` | Passed (part of the 74) |
| Connected identity | `... tests/connected-signin.test.ts tests/federation-access.test.ts tests/federation-verifier.test.ts tests/federation-client.test.ts tests/issuer-check.test.ts tests/roster-projection.test.ts` | Passed (part of the 74) |
| Database qualification and rollback | `... tests/database-check.test.ts tests/migration-rollback.test.ts` | Passed (part of the 74) |
| Database qualification on the rehearsal TLS cluster | `node --env-file=<private rehearsal release.env> tools/check-database.ts` | Before migration 008: 11 of 12 passed, and only `schema version: schema v7, expected v8` failed, as expected. After migration 008: **All 12 checks passed** (PostgreSQL 18, TLS in use, no elevated runtime role, 15 tables with policies, scope and timeouts and advisory locks empty after commit and rollback on one connection, `btree_gist` with 2 exclusion constraints, no prepared statements, listeners or temporary tables, no pooling hazards). A negative control that named the owner login as the runtime login was refused. |
| Migration 008 and rollback rehearsal | Migrate, roll back with `deploy/rollback-008.sql`, migrate again on the rehearsal database | Fingerprint `125bca7fa6ec69f4` (SHA-256 of every row of the 24 pre-existing tables, 185 rows) was identical at v7, after migration 008 (v8), after rollback (v7) and after migrating again (v8). Total elapsed 191 ms. The rehearsal was the one place rollback was exercised on data. A test shows the rollback refuses once an identity link, a link code or a password-less member exists. |
| First-run sequence | `npm.cmd run migrate`, `npm.cmd run api`, `GET /healthz`, `npm.cmd run bootstrap`, then bootstrap and sign-in over HTTP | `TeamFlow schema v8 is ready.`, `TeamFlow API is ready at http://127.0.0.1:5751`, `{"ready":true}`, a 43-character one-time setup code. Reusing the code returned `400 INVALID_CODE`. `/v1/me` returned the new business, role `admin` and one location, and `/v1/roster` returned no rows. The API process was verified by its command line and stopped, and the development database was truncated back to 0 businesses at schema 8. |
| Mobile bundles | `expo export --platform android --platform ios --max-workers 2 --output-dir .local/bundles-v8-final` with `EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1` | Passed. See hashes. iOS native build and runtime still need a Mac. |
| Secret scan | Gitleaks 8.30.1 `dir <fresh copy of git ls-files -co --exclude-standard> --redact` (193 files, about 1.06 MB), `git . --redact --log-opts=--all`, and a positive and a negative control | **0 findings** in the source copy and in the available commit history. The planted-secret control found 1 and the clean control found 0. An earlier scan of this work found 4 matches on publishable-key-shaped strings in test files. The tests now build those samples from a repeating pattern, and the rescan was clean. Git-ignored files such as `.local` private settings were outside the scan. |
| Dependency audit | `npm.cmd audit --omit=dev --json` and `npm.cmd audit --json` | **4 advisories** (3 high, 1 critical): `expo` 58.0.24–58.0.26 (direct), `@expo/fingerprint`, `minimatch` 7.4.0–11.0.7 and `cross-spawn` 7.0.0–7.1.0. All are build-tool dependencies. Upgrading `expo` to 58.1.1 or later is reported as the non-major fix. **Not applied**, because it changes the native toolchain. Earlier records of zero advisories were correct when written. |

### What the invariant tests prove

| Invariant | How it is checked | Negative control |
| --- | --- | --- |
| 2 online h + 3 offline h = 5 approved h = CSV duration, across the November (169-hour week) and March (167-hour week) DST changes | The frozen revision's elapsed milliseconds are recomputed with PostgreSQL arithmetic through a separate owner connection and compared with the API total and the CSV elapsed column. A 2-hour wall-clock pair that is 3 elapsed hours is stored as 3. | The same test would fail if payable time used wall-clock difference |
| Replaying delayed punches changes nothing | Same key and fresh key after acceptance, approval and export. Ledger counts, totals, revision and CSV bytes are compared before and after. | A fresh-key duplicate surfaces for review and `OBSERVATION_OVERLAP` blocks accepting it |
| Different approver required | The review row's reviewer is compared with the employee. A member who is both employee and supervisor is refused on their own week. | `403 FORBIDDEN` |
| Frozen revisions preserved | A later accepted pair creates revision 2 as `submitted`. The administrator still reads revision 1 and exports identical bytes. Exporting revision 2 is refused. | `404 NOT_FOUND` |
| Retried task creation counts once | Same key returns the original task. A new submission is a new task. | Covered by the earlier task-recovery regression |
| Sign-out with queued work, then another member | The real outbox module runs under Node with fakes for only SQLite, Crypto and SecureStore. The second member sees and submits zero of the first member's rows. | Mutations that drop the member from the scope or unbind rows from their operation each fail the test |
| Revoked member denied on read, approval and replay | A revoked reviewer is refused on the next read, approval and exact replay with no new decision. A lost site grant refuses replay. | A reviewer who still holds the grant is unaffected |
| Review filter | Each filter equals a SQL count. Cursors are bound to their filter. An approved week, its revisions, review row, audit trail and export bytes are identical before and after filtering. | A mutation that ignores the filter fails the test |
| Shared agreement fixture | One subject maps to member M with store A and no store B. Store B is refused. Revoking A fails the next privileged operation and its replay. | Both cases assert the exact status and code |

One defect was found and fixed: the outbox bound counted the whole device, so a member who signed out with a full queue locked the next member out. One flaky test was fixed by widening a polling window from 1.5 s to 15 s without weakening its assertion. Both are in the [handoff](10-PROGRESS-AND-HANDOFF.md).

Coverage below the 95% critical-module branch target, for follow-up: `http.ts` 79.22%, `release-config.ts` 81.82%, `migrate.ts` 82.35%, `clock-store.ts` 86.21%, `db.ts` 87.50%, `credentials.ts` and `failure.ts` 88.89%, `timesheet-routes.ts` 89.80%, `database-check.ts` 90.48%, `directory.ts` 90.91%, `tasks.ts` 94.12%, `timeclock.ts` 94.44% and `contracts.ts` 60.00%. Several are untouched by this work.

### Hashes

| Artifact | SHA-256 |
| --- | --- |
| `migrations/008_identity_links.sql` | `0a8a7e035ce8038ae17798560dedada3f278cbc6a82680a97dfac08069abba1d` |
| `deploy/rollback-008.sql` | `357e376045f3648cc3cc8a2a5665f2063a016b938d6b77d841bbb0ff4f1439cb` |
| `tools/check-database.ts` | `10fb67765cdf6225685536f68aed3c387d5440607975f50b54241b5eee94d828` |
| `tools/check-issuer-settings.ts` | `22967572de1947588afd6d98d73b50741605f4778cc371c6c95d617dfe24cc9b` |
| Android Hermes bundle `index-c832cd47817e37494eadc46e093f8274.hbc`, 3,469,186 bytes | `029f408d9ba9529c4d3fb87dfbd62a29f6750d833922cbbf71465a1f2d354309` |
| iOS Hermes bundle `index-e360721a838642910b9a418c3e18dccf.hbc`, 3,469,986 bytes | `53e1bf2ee7f6c24a89fe5225074a7afdbea04f639f4dc562ce51b68014c892c3` |

These are JavaScript build artifacts, not signed packages. No APK or AAB was built in this work, so the V7 signed artifacts above are unchanged and do not contain this work.

### Not run, and why

- **Release database witness.** `tools/release-db-witness.ts` was not re-run. It needs a fresh empty `teamflow_rehearsal` database, and creating one required the rehearsal cluster's administrator secret. The permission system declined that read, and I did not retry or work around it. Its last passing run is the November 30 entry above, against schema v7. `tools/check-database.ts` and the migration rehearsal on the existing rehearsal database stand in for part of it.
- **Android and iOS device or emulator witnesses.** No new device capture was made in this section, so the Timesheets filter, the Accept/Exclude clock review controls and connected sign-in had no new screenshots. The README used the eight existing captures from November 24–27 and said so. The [later recapture](#december-5-2026-readme-screenshots-roster-contract-and-replay-attribution) replaced those images and covers the Accept/Exclude controls. The Timesheets filter and connected sign-in still have no screenshots.
- **Real providers, Supabase and Neon.** Tests use a synthetic issuer with generated keys. No provider callback, redirect, cancellation or expiry was exercised against a real provider, and no Neon database was qualified.
- **CommerceHub.** No CommerceHub file was changed and nothing there was contacted. The workforce directory is a proposal.

### Owner actions and open gates for connected release

| Prerequisite | Owner | Acceptance check |
| --- | --- | --- |
| Create a Supabase project for staging and another for production. Turn off new user sign-ups and anonymous sign-ins. | Owner | `node tools/check-issuer-settings.ts` exits 0 for the project (public key only, no service key) |
| Register Google, Microsoft (Azure), Apple and Facebook applications and enable them in each project | Owner | A real sign-in with each provider reaches the app. Also test cancellation, an expired session, an unprovisioned first sign-in (ends at `NOT_PROVISIONED`) and a revoked member. |
| Add `<application ID>://auth/callback` to each project's redirect allow-list and build with the four public inputs | Owner | A physical Android device completes the redirect. The build refuses a partial or secret-bearing input set. |
| Decide on Supabase automatic identity linking and test two providers that share an email | Owner | Access follows only the subject the operator linked |
| Create the Neon project and the `teamflow_migrator` and `teamflow_app` roles with SQL (not the console) | Owner | `tools/check-database.ts` passes on the pooled string and on the direct string |
| Add `TEAMFLOW_RELEASE_IDENTITY` (`federated`) and `TEAMFLOW_FEDERATION_ISSUER` to the runtime settings | Owner | `/healthz` returns ready over HTTPS and password sign-in returns 404 |
| Choose and qualify an API host. The $0 estimate covers only Neon and Supabase. | Owner | The release database witness passes through that host |
| Re-run `tools/release-db-witness.ts` on a fresh rehearsal database | Owner with the rehearsal cluster secret | Witness output recorded in this file |
| Upgrade Expo to 58.1.1 or later and rebuild | Owner | `npm.cmd audit` reports zero, and the native build and bundle exports pass |
| Agree the staff-directory shape with the CommerceHub owner | CommerceHub owner | A written accepted contract. TeamFlow changes nothing before that. The proposed shape is in [data contracts](04-DATA-AND-API-CONTRACTS.md#staff-reference-and-roster-projection). |
| Approve retention, shared-device handling, deletion route and support ownership | Operating owner | Written approval before any real staff record |

## December 5, 2026: README screenshots, roster contract and replay attribution

**Scope.** Closes the public documentation and screenshot findings on reviewed commit `8054e78`: the README screens were recaptured with a fictional store, dated verification prose left the README and the device-outbox explanation, the offline-to-export walkthrough was checked against one offline punch and extended, and one server-side test was added. No file under `src/`, `server/` or `migrations/` changed, so the behavior proved in the section above is the same code. **Everything ran against synthetic data on loopback. The only device was the dedicated Android emulator. No hosted environment, cloud resource, provider account, physical device, signed build or Play track was used.**

### Revision, inputs and environment

| Item | Value |
| --- | --- |
| Branch and base | `teamflow/connected-identity-and-offline-export` at reviewed commit `8054e78fffcc572aa2d8ed970f14648e504f9a38`. `git fetch origin --prune` found `origin/main` at `0d1d4c8`, which is already an ancestor of `HEAD`, so there was nothing to merge. |
| Working tree | **Uncommitted.** Documents and ten screenshots modified; `tests/replay-attribution.test.ts`, `tools/android-screens.ts` and `tools/android-screens.py` added. Nothing was committed, pushed, deployed or provisioned. |
| Machine | Windows 11 Home 10.0.26300, Node 24.15.0, PostgreSQL 18 (dedicated cluster on `127.0.0.1:5753`, restricted `teamflow_app` role, disposable `teamflow_test_*` databases) |
| Ports | 5751 (API), 5752 (Metro) and 5753 (PostgreSQL) were probed with `node tools/probe-port.mjs` before use. The capture harness bound an ephemeral loopback port for its API. Only the cluster, Metro and emulator started for this work were stopped. Another app's emulator (`emulator-5612`) was running and was not touched. |
| Device | Android 15 x86_64 emulator `TeamFlow_API35` as `emulator-5596`. Its identity was verified with `adb -s emulator-5596 emu avd name`, and the capture harness refuses to run on any other AVD. |
| App build | The development-client debug APK `com.localportfolio.teamflow.dev` already installed on that emulator. It was not rebuilt or reinstalled. JavaScript came from Metro serving the working tree, and `git diff --name-only 8054e78 -- src server migrations` lists no file. The development client's **Tools** button was switched off in its own menu so no gear overlay is drawn. |
| Dataset | One fictional business, Lakeside Grocers, one location (Lakeside Market, `America/Chicago`) and four people: Naomi Whitfield (administrator), Daniel Okafor (supervisor), Priya Raman and Marcus Bell (staff). The harness created them through the real HTTP API in a disposable database and dropped it afterward. The persistent development database was not used. |

### The ten recaptured screenshots

`node --env-file=.local/connection.env tools/android-screens.ts emulator-5596` seeds the dataset and starts `tools/android-screens.py`, which signs in as each role on the device, waits for each screen's text, sets the status-bar clock to the device time and takes the screenshot. It changes no app code. The fourth run passed. The first three stopped inside the capture driver (the Today card sat below the fold after earlier data was seeded, the app reused an open connection after the loopback mapping was removed, and the administrator's last sign-out ran from the wrong screen), and each was fixed in the driver. Only the fourth run's images are used.

| File | What is on the screen | How it was produced |
| --- | --- | --- |
| `staff-today.png` | Priya's **Today**: greeting, **Timeclock**, published Lakeside Market shift | On the device. The shift was created and published by Daniel through the API. |
| `clock-staff-online.png` | **Clocked in** with a confirmed server time | Real taps on **Clock in** and **Confirm** |
| `clock-staff-offline.png` | Two punches marked **Awaiting sync** and the connection warning | Real taps with the loopback mapping removed, so the punches were sealed in the device outbox |
| `supervisor-publication.png` | The published shift, revision 2, as Daniel sees it | On the device. The shift itself came from the API. |
| `clock-supervisor-review.png` | **Clock review** with device capture time, server receipt time and **Accept both punches** | On the device, after the staff outbox delivered when the mapping was restored |
| `task-assigned.png` | Task details, assigned to Priya | On the device. The task came from the API. |
| `task-completion-reviewed.png` | A completion report captured before the task moved to Marcus Bell, marked reviewed | **Not typed on the device.** Start, reassignment, a completion with a capture time 25 minutes earlier and the supervisor's review were sent through the same API routes the app uses. The screen was read on the device. |
| `administrator-setup.png` | Naomi's **Business setup** | On the device |
| `timesheet-approved.png` | Week of 2026-11-23, approved revision 1, total 5 hours, intervals 9:00 to 11:00 AM and 1:00 to 4:00 PM | On the device. The week was **seeded**: a 2-hour entry inserted by SQL through the owner connection (the same shape as `tests/timesheet-fixture.ts`), the 3-hour pair delivered through `POST /v1/observations`, accepted and approved by Daniel, and submitted by Priya. |
| `timesheet-export.png` | `teamflow-2026-11-23-r1.csv` with elapsed milliseconds 7200000 and 10800000 | Real tap on **Prepare approved CSV** |

The earlier bytes of these files are in Git history. Four other evidence images were inspected and **not replaced**: `clock-dark-large-text.png`, `task-completion-pending.png`, `task-completion-reconciliation.png` and `timesheet-submitted.png`. They are linked only from the dated sections above, not from the README. They still show the development client's gear button and fixture account names (`Fixture task-first`, `Fixture period-worker`) and the `Test Floor` location, so they are historical evidence of those witnesses and should not be reused as product screenshots.

### Commands and outcomes

| Check | Command | Result |
| --- | --- | --- |
| Baseline before any change | `npm.cmd run typecheck`, then `npm.cmd test` | typecheck exit 0. **74 passed, 0 failed, 0 skipped**, 103.7 s |
| Capture, fourth run | `node --env-file=.local/connection.env tools/android-screens.ts emulator-5596` | Exit 0. The harness asserted an approved total of 5 hours and, through a separate owner connection, read the week's stored elapsed time: `{"approvedWeek":"2026-11-23","storedElapsedMs":18000000,"approvedTotalMs":18000000}` |
| New test | `node --env-file=.local/connection.env --test --test-concurrency=1 tests/replay-attribution.test.ts` | **1 passed**, 1.3 s. A second employee who sends the first employee's exact clock-in and clock-out under the first employee's operation keys creates two new rows of their own, so the table holds four observations (two per employee, read through the owner connection), the first employee's rows are unchanged, no entry or accepted resolution exists, and the first employee's own replay returns the original receipts. No mutation control was run for it. |
| Static | `npm.cmd run typecheck`, `lint`, `format:check`, `check:content` | All exit 0 (130 files checked by Biome) |
| Full tests | `npm.cmd test` (equals `node --env-file-if-exists=.local/connection.env --test --test-concurrency=1 tests/*.test.ts`) | **75 passed, 0 failed, 0 skipped**, 67.6 s, run after the emulator and Metro were stopped. The 75 are the baseline 74 plus the new test. |
| Markdown links | A script checked every relative link, image path and `#fragment` against GitHub heading slugs in all 24 Markdown files of the repository | 392 links checked, **0 failures**. A control file with one broken file link and two broken fragments was reported as exactly those three. |
| README render | The README was converted to HTML locally with `marked` 15 and opened in a headless browser (nothing was uploaded) | Images load, the 3-, 4- and 2-column tables fit the content width, and the captions read as written |
| Images | Each changed image was opened at its README display width (200 px, or 180 px for the four-column supervisor row) | No gear overlay, no `Fixture` label, readable at that size. The home-indicator bar overlaps the bottom edge of the Today and clock screens, as it does on the device. |

`npm.cmd run coverage` and `npm.cmd audit` were not re-run: no dependency, `server/` or `src/domain/` file changed. The coverage figures and audit advisories recorded above stand.

### Not run, and why

- **Hosted environment, physical device and Play track.** None exists or was authorized. Everything above is local tests, the emulator and loopback.
- **Real providers, Supabase and Neon.** Unchanged from the section above: no provider callback, redirect or Neon database was exercised.
- **Timesheets filter and connected sign-in screenshots.** Still absent. The README says so.
- **A signed or rebuilt APK.** The installed development client was reused, and no APK or AAB was built in this work.

### Producer and owner gates

| Gate | Producer or owner | Missing contract and exact enablement check |
| --- | --- | --- |
| CommerceHub staff directory | CommerceHub owner | A written, accepted directory contract. The consumer side exists: the five inputs of `POST /v1/admin/identities` and the six-field roster are described in [data contracts](04-DATA-AND-API-CONTRACTS.md#staff-reference-and-roster-projection). Enablement check: add one directory record through that route, then read an administrator `GET /v1/roster` and confirm the same handle, name, role and location with exactly six fields (`tests/roster-projection.test.ts` asserts this today). |
| Everything in the connected-release table above | Owner | Unchanged |
