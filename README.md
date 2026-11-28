# TeamFlow Mobile

For production implementation, read the [current work orders and release instructions](AGENTS.override.md) together with the existing app specification and universal standard.

**TeamFlow mobile — shift scheduling, timeclock, timesheets and tasks for store staff on Android and iOS.**

| Pairs with | Repository |
| --- | --- |
| Web frontend / API | None yet. TeamFlow is a standalone app with its own API (`server/`) |
| Planned directory integration | [commercehub-frontend](https://github.com/gopichand-retail-apps/commercehub-frontend) · [commercehub-backend](https://github.com/gopichand-retail-apps/commercehub-backend) |

TeamFlow is a standalone mobile app in the [gopichand-retail-apps](https://github.com/gopichand-retail-apps) portfolio. None of the ten retail systems owns staff scheduling or time, so TeamFlow ships its own TypeScript API and PostgreSQL database. A connected mode that reads businesses, locations and memberships from CommerceHub is planned, not live.

TeamFlow lets a supervisor publish a shift and a staff member view the confirmed assignment, clock in and out, and send offline observations for review. Weekly timesheets use independent approval, versioned corrections and approved CSV. Staff can start and complete assigned tasks. Supervisors can reassign tasks and review delayed completions. The local app runs on Windows with a private PostgreSQL cluster, a loopback API and a native Android development build. Use fictional business, account and location names.

**Version** 0.1.0 · **Targets** Android and iOS · **Scope** TF-01 scheduling, TF-02 timeclock, TF-03 timesheets and TF-04 tasks.

## Stack

- **Mobile:** React Native 0.88, Expo SDK 58 (development client), TypeScript 6, React Navigation 7, TanStack Query 5, expo-sqlite (offline queue), expo-secure-store, Temporal polyfill
- **API:** Node.js 24 running TypeScript directly, node-postgres, Zod 4
- **Database:** PostgreSQL 18 with `btree_gist` and row-level policies
- **Tooling:** Biome, Node.js test runner with coverage gates

## Screenshots

| Administrator setup | Supervisor publication | Staff Today | Clock in (online) |
| --- | --- | --- | --- |
| <img src="docs/evidence/administrator-setup.png" alt="Administrator setup" width="200"> | <img src="docs/evidence/supervisor-publication.png" alt="Supervisor publishing a shift" width="200"> | <img src="docs/evidence/staff-today.png" alt="Staff Today screen" width="200"> | <img src="docs/evidence/clock-staff-online.png" alt="Staff clocking in online" width="200"> |

| Offline clock observation | Timesheet approved | Task assigned | Task completion reviewed |
| --- | --- | --- | --- |
| <img src="docs/evidence/clock-staff-offline.png" alt="Offline clock observation" width="200"> | <img src="docs/evidence/timesheet-approved.png" alt="Approved weekly timesheet" width="200"> | <img src="docs/evidence/task-assigned.png" alt="Assigned task" width="200"> | <img src="docs/evidence/task-completion-reviewed.png" alt="Reviewed task completion" width="200"> |

More evidence: [Timeclock](docs/RELEASE-EVIDENCE.md#android-timeclock-witness) · [Timesheets](docs/RELEASE-EVIDENCE.md#android-timesheet-witness) · [Tasks](docs/RELEASE-EVIDENCE.md#android-task-witness) · [Android APK and verification](docs/RELEASE-EVIDENCE.md)

## Run locally

Prerequisites are Node 24.15.0 with npm 11.12.1, PostgreSQL 18.7 with `btree_gist`, JDK 17, Android SDK 37, CMake 3.31.6 and NDK 27.1.12297006. Use the workspace Node or an equivalent local installation. Download/install dependencies locally. [Platform support](docs/DEVICE-COMPATIBILITY.md) · [Tool sources and cost](docs/INFRASTRUCTURE-AND-COST.md)

```powershell
npm.cmd ci
powershell.exe -NoProfile -File tools/local-db.ps1 -PgBin '<local PostgreSQL bin directory>'
npm.cmd run api
```

The database helper initializes a dedicated cluster once and maintains `.local/connection.env`. See [configuration](.env.example). API readiness is at `http://127.0.0.1:5751/healthz`. In a second terminal run `npm.cmd run bootstrap` and enter the one-time code directly in the app. [Onboarding walkthrough](docs/REAL-DATA-ONBOARDING.md)

### Android

```powershell
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:EXPO_NO_TELEMETRY = '1'
$env:EXPO_OFFLINE = '1'
npm.cmd run prebuild:android
android\gradlew.bat -p android -I "$PWD\tools\windows-cmake.init.gradle" :app:assembleDebug -PreactNativeArchitectures=x86_64 --max-workers=2
adb -s <test-emulator> install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s <test-emulator> reverse tcp:5751 tcp:5751
adb -s <test-emulator> reverse tcp:5752 tcp:5752
npm.cmd start
```

Open the local development server from the TeamFlow dev launcher, or open the `teamflow-dev` app using the Expo development-client URL printed by the CLI. Use the QA emulator serial for every ADB command. The APK above targets x86_64. [Native build and cleanup](docs/07-MOBILE-BUILD-AND-RELEASE.md)

### iOS

On a compatible Mac with Xcode 26.4 or later, run `npm ci`, generate iOS sources with `npx expo prebuild --platform ios --no-install`, and use `npx expo run:ios --port 5752` for a locally installed simulator build. The simulator needs the TeamFlow API on its host loopback. Windows can export the iOS JavaScript bundle. See the [release evidence](docs/RELEASE-EVIDENCE.md) for verified platforms.

## Verification

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run format:check
npm.cmd run check:content
npm.cmd test
npm.cmd run coverage
npm.cmd audit --omit=dev
```

Tests require the dedicated PostgreSQL cluster. They use randomly named, disposable databases and ephemeral loopback API ports. [Acceptance evidence](docs/06-TEST-AND-ACCEPTANCE.md) · [Requirements matrix](docs/REQUIREMENTS-TRACEABILITY.md)

## Source

- `src/` contains the Expo native UI, runtime response schemas and shared time rules.
- `server/` contains the v1 HTTP API, local identity, workforce directory and versioned commands.
- `migrations/` contains the PostgreSQL schema and row policies.
- `tests/` covers local identity, scope, publication, timeclock, timesheets, task reconciliation and concurrent writes.

[Start here](docs/00-START-HERE.md) · [Architecture](docs/03-ARCHITECTURE.md) · [Current handoff](docs/10-PROGRESS-AND-HANDOFF.md)

TeamFlow uses open-source Expo, React Native, PostgreSQL and their pinned dependencies. Original app art is in `assets/`. Distribution, permanent application IDs and a project license remain owner decisions.
