# Release evidence

The first milestone targets a local Android development build. Review [commands](07-MOBILE-BUILD-AND-RELEASE.md) and the [device matrix](DEVICE-COMPATIBILITY.md) for platform boundaries.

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
