# TeamFlow Mobile

**Shift scheduling, timeclock, timesheets and tasks for store staff, on Android and iOS.** A staff member clocks in even when the store's Wi-Fi is down, a second person approves the hours, and payroll reads an approved file whose hours match what was approved.

For production work, read [the work orders and release instructions](AGENTS.override.md) with the existing specification and universal standard. Everything below uses synthetic businesses, people and locations.

**Version** 0.1.0 · **Targets** Android and iOS · **Scope** scheduling, timeclock, timesheets and tasks (TF-01 to TF-04) · **Checks and open gates** [Release evidence](docs/RELEASE-EVIDENCE.md)

## What each reader sees

One fictional store, Lakeside Grocers, and one week pass through three people: Priya Raman (staff), Daniel Okafor (supervisor) and Naomi Whitfield (administrator). Start with the role that matches you.

### Staff: see the shift, clock in, keep working offline

| Today | Clock in (online) | Clock in (offline, saved on the device) |
| --- | --- | --- |
| <img src="docs/evidence/staff-today.png" alt="Priya Raman's Today screen: Timeclock, and the published Lakeside Market shift" width="200"> | <img src="docs/evidence/clock-staff-online.png" alt="Priya clocked in with a confirmed server time" width="200"> | <img src="docs/evidence/clock-staff-offline.png" alt="Two punches saved on the device, marked Awaiting sync, while the API is unreachable" width="200"> |

An offline punch is stored encrypted on the phone with the time the device captured it. It stays marked **Awaiting sync** and is delivered later with its original key, so a retry or a second delivery cannot add hours.

### Supervisor: publish shifts, review offline punches, assign tasks

| Published shift | Review offline punches | Assign a task | Review a delayed task completion |
| --- | --- | --- | --- |
| <img src="docs/evidence/supervisor-publication.png" alt="The published Lakeside Market shift as the supervisor sees it" width="180"> | <img src="docs/evidence/clock-supervisor-review.png" alt="Clock review showing device capture time and server receipt time for two punches, with Accept both punches" width="180"> | <img src="docs/evidence/task-assigned.png" alt="A task assigned to Priya Raman" width="180"> | <img src="docs/evidence/task-completion-reviewed.png" alt="A completion report captured before the task was reassigned, marked reviewed" width="180"> |

In **Clock review** the supervisor compares each punch's device capture time with the server receipt time, then chooses **Accept both punches**, **Exclude both punches** or **Exclude this punch** with a reason. The supervisor also approves or returns weekly timesheets. A supervisor can never approve their own time.

### Payroll reader (administrator): read the approved week and its file

| Approved week | Approved CSV |
| --- | --- |
| <img src="docs/evidence/timesheet-approved.png" alt="The administrator's view of the approved week, revision 1, ready to prepare a CSV" width="200"> | <img src="docs/evidence/timesheet-export.png" alt="The prepared CSV with the elapsed milliseconds column" width="200"> |

The administrator sees approved revisions only. Priya's week of November 23, 2026 holds 2 accepted online hours and 3 accepted offline hours, so the approved total is 5 hours. The CSV is named for the frozen revision (`teamflow-2026-11-23-r1.csv`) and its last column is elapsed milliseconds (7,200,000 and 10,800,000), which sum to the approved total of 18,000,000. [Step by step](docs/03-ARCHITECTURE.md#7-walkthrough-one-offline-punch-to-an-approved-csv)

> **About these images.** They are screenshots of the Android development build on the dedicated emulator, with fictional people and a fictional store created through TeamFlow's own API. Priya's punches, the offline delivery and the CSV export were done by tapping on the device. The shift, the task with its reassignment and completion report, and the approved week (a recorded 2-hour entry and a 3-hour offline pair that a supervisor accepted) were seeded through the same API and then opened on the device. The review-state filter on Timesheets and the connected sign-in buttons have no screenshot. How and when each image was captured is in the [release evidence](docs/RELEASE-EVIDENCE.md#december-5-2026-readme-screenshots-roster-contract-and-replay-attribution).

## Services

| Service | Address | Owner and start | Needed for |
| --- | --- | --- | --- |
| PostgreSQL 18 (dedicated cluster) | `127.0.0.1:5753` | You, with `tools/local-db.ps1` | Every record. Nothing works without it. |
| TeamFlow API (Node 24) | `http://127.0.0.1:5751` | You, with `npm.cmd run api` | The app and every check |
| Metro (Expo dev server) | `127.0.0.1:5752` | You, with `npm.cmd start` | The development app on a device or emulator only |
| Release rehearsal PostgreSQL and API | `127.0.0.1:5757` and `127.0.0.1:5758` (TLS) | Only the release rehearsal | Not needed for local use |

Everything binds to loopback. Before you start anything, probe the port with `node tools/probe-port.mjs <port>`. Exit code 0 means free. If a port is occupied, something else owns it: do not stop it. Use a different port only through the documented setting `TEAMFLOW_API_PORT`.

## Configuration

Local settings live in `.local/connection.env`, which `tools/local-db.ps1` writes. [`.env.example`](.env.example) shows the shape. Never commit the real file.

| Setting | Meaning | Who holds it |
| --- | --- | --- |
| `TEAMFLOW_DATABASE_URL` | The API's restricted login (`teamflow_app`). No schema changes, no row-security bypass. | API process |
| `TEAMFLOW_MIGRATION_URL` | The schema owner (`teamflow_migrator`). Used by `migrate` and `bootstrap` only. | Operator terminal |
| `TEAMFLOW_API_PORT` | API port. Default 5751. | API process |
| `TEAMFLOW_TEST_DATABASE_ADMIN_URL`, `TEAMFLOW_TEST_DATABASE_URL` | Let tests create and drop disposable `teamflow_test_*` databases. | Test runs |

A release build adds `TEAMFLOW_RELEASE_*` settings, including `TEAMFLOW_RELEASE_IDENTITY` (`password` or `federated`). See [the runtime example](deploy/runtime.env.example), [the Android example](deploy/android.env.example) and [build and release](docs/07-MOBILE-BUILD-AND-RELEASE.md).

## Startup order

1. **Database.** `tools/local-db.ps1` starts the dedicated cluster.
2. **Schema.** `npm.cmd run migrate` applies the versioned migrations. The API refuses to report ready unless the schema is exactly the version it expects (8).
3. **API.** `npm.cmd run api`.
4. **Health check.** `GET http://127.0.0.1:5751/healthz` must return `{"ready":true}`. It returns 503 if the schema version is wrong.
5. **First administrator.** `npm.cmd run bootstrap` prints a one-time setup code that lasts 15 minutes.
6. **App.** Metro, then the development client. Enter the code in the app's first-administrator form.

Stop in reverse order. Stop only what you started, and check the process command line before stopping a PID.

## Tested first-run command sequence

Run from the repository root in PowerShell with Node 24.15.0 on the path. The [release evidence](docs/RELEASE-EVIDENCE.md#december-5-2026-connected-identity-and-the-offline-to-export-proof) records when this sequence was last run and what it returned.

```powershell
npm.cmd ci
powershell.exe -NoProfile -File tools/local-db.ps1 -PgBin '<local PostgreSQL bin directory>'
npm.cmd run migrate        # prints: TeamFlow schema v8 is ready.
npm.cmd run api            # prints: TeamFlow API is ready at http://127.0.0.1:5751
# second terminal
Invoke-WebRequest -UseBasicParsing http://127.0.0.1:5751/healthz   # {"ready":true}
npm.cmd run bootstrap      # prints: TeamFlow setup code (15 minutes): <one-time code>
```

The setup code works once. A second use of the same code is refused with `INVALID_CODE`. The administrator then signs in, and `/v1/me` returns role `admin`, the new business and its first location, and `/v1/roster` is empty. A machine with no cluster yet also needs the first-time cluster initialization in the [onboarding steps](docs/REAL-DATA-ONBOARDING.md).

## What happens when the connection drops

| You do | What the device does | What the server does later |
| --- | --- | --- |
| Clock in or out with no connection | Saves the punch encrypted in SQLite with its capture time and a random operation key | Receives it with that key, keeps the device time and the server receipt time separately, and queues it for a supervisor |
| Complete a task with no connection | Saves the completion note the same way | Applies it to the revision you held, even if the task was reassigned meanwhile, and shows the supervisor both |
| Create a task and lose the reply | Keeps the request and its key until you choose **View created task** or clear it | Returns the original task, never a second one, for the same key |
| Sign out with work waiting | Removes the session and shows counts in **Account**. The queue stays encrypted for you. | Nothing. A different person who signs in on that phone sees none of it and cannot submit it. |
| Your access is revoked | The next read, approval or replay is refused and protected screens are cleared | Revoked members are refused with 401, including exact retries |

Offline time becomes payable only after a supervisor accepts it. A duplicate delivery never adds hours. [Offline-to-export walkthrough](docs/03-ARCHITECTURE.md#7-walkthrough-one-offline-punch-to-an-approved-csv)

## Sign-in modes

| Mode | Who proves identity | When to use |
| --- | --- | --- |
| Password (original) | TeamFlow, with operator-created accounts and one-time codes | Local development and the Android witnesses |
| Connected (`federated`) | Supabase Auth, with Google, Microsoft, Apple or Facebook configured by the owner | A hosted pilot after the owner-side setup below |

In connected mode the administrator adds each person in advance, or issues a one-time link code. The app shows a button only for providers its build configured. Public sign-up is closed at the issuer and in the app, and an email address or domain never grants access. A person with a valid provider login but no link sees "not provisioned" and nothing else. [Connected sign-in contract](docs/04-DATA-AND-API-CONTRACTS.md#connected-sign-in) · [Security](docs/05-SECURITY-AND-PERMISSIONS.md)

## Available and proposed integrations

| Integration | Status | Plain meaning |
| --- | --- | --- |
| TeamFlow's own API and PostgreSQL | **Available** | The only data source today. Schedules, time, timesheets and tasks live here. |
| Password sign-in | **Available** | Works locally and on the signed rehearsal build. |
| Supabase Auth sign-in with four providers | **Built and tested against a synthetic issuer. Not connected to anything real.** | No Supabase project, provider registration or real-device callback exists yet. The owner must create them. |
| Neon PostgreSQL | **Qualification tooling built and run on local PostgreSQL. No Neon project exists.** | `tools/check-database.ts` tells the owner whether a chosen Neon database is safe to use. |
| CommerceHub staff directory | **Proposed only** | TeamFlow does not call CommerceHub and CommerceHub has no such API. The proposed shape and the narrow roster TeamFlow returns are in [data contracts](docs/04-DATA-AND-API-CONTRACTS.md#staff-reference-and-roster-projection), for the CommerceHub owner to accept or change. |
| RetailFlow, StockSync, FulfillOps | **Not integrated** | They own sales, inventory and fulfillment. TeamFlow does not read them. |

## Next retail improvement

**Missed-punch requests.** Today a forgotten clock-out can only be fixed by a correction inside a recorded interval, or by a supervisor accepting or excluding what was captured. A store manager needs the member to ask, and a different supervisor to approve, an interval that was never captured, with a reason, a limit and a frozen revision. That removes the most common reason payroll waits on a phone call. It needs three owner decisions first (who may add uncaptured time, how far back, and how much), then migration 009 and the same invariant tests used for the offline path. Reminders (TF-05) stay on the [backlog](docs/09-IMPLEMENTATION-BACKLOG.md).

## Run the app on a device

Prerequisites are Node 24.15.0 with npm 11.12.1, PostgreSQL 18 with `btree_gist`, JDK 17, Android SDK 37, CMake 3.31.6 and NDK 27.1.12297006. [Platform support](docs/DEVICE-COMPATIBILITY.md) · [Tool sources and cost](docs/INFRASTRUCTURE-AND-COST.md)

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

Use the dedicated TeamFlow emulator serial for every ADB command and never touch another app's emulator. The APK targets x86_64. [Native build and cleanup](docs/07-MOBILE-BUILD-AND-RELEASE.md)

On a Mac with Xcode 26.4 or later, generate iOS sources with `npx expo prebuild --platform ios --no-install` and run `npx expo run:ios --port 5752`. Windows can only export the iOS JavaScript bundle. Verified platforms are in the [release evidence](docs/RELEASE-EVIDENCE.md).

## Verification

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run format:check
npm.cmd run check:content
npm.cmd test                  # every test file, one at a time, using .local/connection.env
npm.cmd run coverage          # the same tests with 90% line, branch and function gates
npm.cmd audit --omit=dev
```

Tests need the dedicated PostgreSQL cluster. They create randomly named disposable databases and ephemeral loopback ports. To run only the offline-to-export proof, or only the check that another employee cannot record time under the first employee's keys:

```powershell
node --env-file=.local/connection.env --test --test-concurrency=1 tests/offline-export.test.ts
node --env-file=.local/connection.env --test --test-concurrency=1 tests/replay-attribution.test.ts
```

To qualify a database for release (works for any PostgreSQL provider, including Neon): `node --env-file=<private release.env> tools/check-database.ts`. [Acceptance evidence](docs/06-TEST-AND-ACCEPTANCE.md) · [Requirements matrix](docs/REQUIREMENTS-TRACEABILITY.md) · [Release evidence and owner actions](docs/RELEASE-EVIDENCE.md)

## Source map

- `src/` is the Expo native app: screens in `src/features/`, offline outbox and sessions in `src/data/`, shared schemas and time rules in `src/domain/`.
- `server/` is the HTTP API, identity, federation, directory, timeclock, timesheets, tasks and the database check.
- `migrations/` is the PostgreSQL schema and row policies, versions 1 to 8.
- `tests/` holds the real-PostgreSQL suites and the Node-side device-outbox harness.
- `tools/` holds local database, qualification and Android witness helpers, including `android-screens.ts` and `android-screens.py`, which seed a fictional store and capture the README screenshots from the development build. `deploy/` holds release examples and the migration 008 rollback.

[Start here](docs/00-START-HERE.md) · [Architecture](docs/03-ARCHITECTURE.md) · [Data and API](docs/04-DATA-AND-API-CONTRACTS.md) · [Current handoff](docs/10-PROGRESS-AND-HANDOFF.md)

TeamFlow uses open-source Expo, React Native, PostgreSQL and their pinned dependencies. Original app art is in `assets/`. Distribution, permanent application IDs and a project license remain owner decisions.
