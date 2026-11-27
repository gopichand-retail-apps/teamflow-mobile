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
