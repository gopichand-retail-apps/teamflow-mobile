# Mobile build and release

Local builds use Expo Continuous Native Generation. Generate the native directories from the pinned npm lock, app config and platform tools. The V7 Windows release rehearsal uses Gradle 9.4.1, JDK 21, SDK 37, NDK 27.1.12297006 and CMake 3.31.6. The Windows Gradle init script selects CMake and bounds generated object paths. [Windows Gradle init script](../tools/windows-cmake.init.gradle) · [Development commands](../README.md)

Development Android uses the debug application ID `com.localportfolio.teamflow.dev`, version 0.1.0, code 1. The iOS development bundle uses the same identifier. Permanent namespaces and signing remain owner decisions. The app's local HTTP client is gated to a development JavaScript bundle. A distribution build needs an approved application ID, owner-controlled signing and a working authenticated HTTPS endpoint. [Artifact and install evidence](RELEASE-EVIDENCE.md)

Stop TeamFlow API and Metro with Ctrl+C in their owning terminals. Remove only the two TeamFlow ADB reverse rules on the verified emulator. `tools/local-db.ps1 -PgBin <path> -Stop` performs a fast PostgreSQL stop for the dedicated cluster. Preserve `.local/postgres` and its connection settings to retain local records.

Before keeping meaningful records, use a compatible PostgreSQL `pg_dump` for a format retaining schema and data. Restore into a separate dedicated database and compare membership IDs, counts, shift revisions, receipts and audit links. The [restart witness](06-TEST-AND-ACCEPTANCE.md) verified durability through a full PostgreSQL restart. The [cold restore witness](06-TEST-AND-ACCEPTANCE.md) also verified a physical backup under PostgreSQL 18.7. Retention policy and production recovery targets are pending. If migration fails, capture the error and inspect schema versions and the local log. Preserve the existing data directory for diagnosis and forward repair. [Security](05-SECURITY-AND-PERMISSIONS.md)

## Android release profiles

| Profile | API origin and trust | Package and signing |
| --- | --- | --- |
| Local IT | `http://127.0.0.1:5751` in a development bundle | Existing development ID and debug install |
| Rehearsal | Loopback or Android emulator host alias over HTTPS. The app trusts the disposable rehearsal CA for the configured host. | `com.localportfolio.teamflow.rehearsal` and a disposable test key |
| Staging | Exact operator-approved DNS HTTPS origin, standard Android system trust | Approved ID ending in `.staging`, separate staging key |
| Production | Exact owner-approved DNS HTTPS origin, standard Android system trust | Permanent Play application ID and protected upload signer |

Start with an isolated source checkpoint and the frozen lockfile. Export the public inputs in [the Android environment example](../deploy/android.env.example). Set the last delivered version code and a greater candidate code. Provide the four signing inputs through secret storage. For a rehearsal, also set `TEAMFLOW_REHEARSAL_CA_FILE` to the public test CA. Keep the HTTPS origin stable for upgrades within the same environment so the saved credential and pending records stay addressable. Moving the origin or environment requires a planned cutover with pending work reconciled first.

```powershell
npm.cmd ci
node node_modules/expo/bin/cli prebuild --platform android --no-install
Set-Location android
.\gradlew.bat --no-daemon --max-workers=2 -I ../tools/windows-cmake.init.gradle :app:bundleRelease
```

Use a fresh Expo-generated project when changing profile or version. On Windows use a short physical directory for the isolated build. A substituted drive caused React Native codegen to resolve inputs and dependencies on different drive roots. Use the actual generated wrapper version and a compatible JDK. The release task checks the Expo/Metro inputs and signing variables before packaging. Confirm the application ID, next version code and certificate fingerprint in the owner’s Play record before building for upload.

Validate the AAB with bundletool and `jarsigner -verify`. Dump the base manifest and bundle config. Compare the signed package, build code, target SDK, permissions and certificate with the reviewed record. Run `python tools/verify-android-bundle.py <bundle>` for the ARM64 release. For the dual-ABI emulator rehearsal use `--allow-x86-rehearsal`. Use `zipalign -c -P 16 -v 4` on extracted APKs and verify `adb shell getconf PAGE_SIZE` before a 16 KB runtime check. Upload signing proves the publisher’s upload identity. A package installed from Play must be verified against the separate Play app-signing certificate. [Play target API](https://support.google.com/googleplay/android-developer/answer/11926878) · [16 KB compatibility](https://developer.android.com/guide/practices/page-sizes) · [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756)

## Play listing and review draft

#### Short description

Publish shifts, record work time and review timesheets for your team.

#### Full description

TeamFlow is for staff and supervisors in an enrolled business. Staff can check published shifts, clock in and out, complete assigned tasks and submit worked time. When a connection drops during a session, the app can save supported punches and task completions on the device for later sync. A supervisor can publish shift revisions and review time exceptions. Business administrators can export approved timesheet totals. Access requires an account provisioned by the business.

| Listing promise | Journey and release check |
| --- | --- |
| Published shifts | Supervisor saves and publishes. An authorized staff member opens Today. A different staff member sees only their own assignments. |
| Record work time and offline changes | Staff captures a punch, saves offline observations during a connection loss, hands off the device and signs back in. The originating account sees its queued records. Reconnection delivers the original operations for review. |
| Assigned tasks | Staff opens, starts and completes an assignment. Supervisor verifies its version and audit after reconnecting. Retry a task creation with a lost reply and inspect the original assignment before creating another. |
| Review and export | An independent supervisor can load older weeks and corrections, reconcile captured time and approve a revision. An admin exports that approved revision and compares the CSV duration with PostgreSQL. |

Reviewer access requires a synthetic tenant with enrolled staff, a second staff account, an independent supervisor and an administrator. Send the credentials only through Play Console app access after the owner approves the track. The reviewer can run the journeys above from a regular network without developer tools. The owner must choose managed private or public distribution, confirm account-specific testing requirements in Play Console and record the approved audience, rating, support URL and screenshots from the intended build. [Play testing](https://support.google.com/googleplay/android-developer/answer/14151465)

### Privacy and support publication draft

TeamFlow uses your business, staff account and assigned locations to show your schedule and assignments. The service receives account details, work times, correction reasons, task notes and activity history to operate the workforce features. Passwords are hashed on the service. The app stores its session credential in protected device storage. Supported pending clock records and task operations are encrypted on the device and are available to the account that recorded them. Sign-out removes the local session credential. Pending work remains available for that staff member to reconcile after signing back in. Your business controls access by role. Authorized administrators can export approved time records.

Contact your employer’s TeamFlow administrator to correct a work record, recover access or request account and data deletion. The public support page must identify the actual support contact and a request route that works without signing in. The published policy must identify the operator and explain what workforce records are retained, why and for how long. The in-app enrollment flow creates a membership and credential, so treat Play’s in-app and external deletion request requirements as a submission gate. The current administrator revocation action disables access. An in-app deletion request route and working external request address still require implementation and operator approval.

| Data safety review item | Expected declaration for the inspected app path |
| --- | --- |
| Account and work records sent to the API | Review name, user IDs, other user-generated content and app activity categories with the operator. Includes staff identity, task and time records, corrections and business audit. |
| Transport and local storage | HTTPS for release traffic. Device credentials use SecureStore. Outbox payloads use authenticated encryption with device-held keys. Verify backup rules and merged permissions in the signed artifact. |
| Location, advertising and analytics | The workflow uses employer-assigned worksites. It has no GPS collection, ads or analytics integration in the source reviewed for this build. Confirm the final SDK inventory and provider processing before submitting. |
| Recipients and data removal | Employer-authorized staff and service operators access the data for workforce functions. Confirm actual SDK/provider handling, sharing exemptions, retention, support and deletion before completing the form. |

[Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) · [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111)

## Connected sign-in build inputs

Added December 5, 2026. A release build either offers connected sign-in with a complete, safe set of four **public** inputs, or none of them. A partial set fails before any native code is generated. [Example inputs](../deploy/android.env.example)

| Input | Rule enforced by [release.cjs](../config/release.cjs) |
| --- | --- |
| `EXPO_PUBLIC_TEAMFLOW_ISSUER_URL` | The Supabase project origin: HTTPS, a host name, no path, port, query or fragment |
| `EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY` | The project's publishable key. A key that starts with `sb_secret_` or is a signed key with the `service_role` claim is refused. |
| `EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS` | A comma-separated, duplicate-free list from `google`, `azure`, `apple`, `facebook`. The sign-in screen shows one button per entry and refuses any other provider. |
| `EXPO_PUBLIC_TEAMFLOW_AUTH_CALLBACK` | Exactly `<application ID>://auth/callback` |

The same rules run in the app at start-up ([federation.ts](../src/domain/federation.ts)) and in the build ([release.cjs](../config/release.cjs)), and a test runs both on identical inputs so they cannot drift. [federation-client test](../tests/federation-client.test.ts)

Expo registers the application ID as the app's URL scheme for a release build ([app.config.mjs](../app.config.mjs)), so the callback opens TeamFlow. The device browser handles the login and hands the one-time code back through that address. The Gradle release check ([teamflow-release.gradle](../config/teamflow-release.gradle)) fails the bundle if the connected inputs are present in the environment but were not part of the generated profile, so a build cannot pick up sign-in settings that were never reviewed. The development client keeps password sign-in only.

Both the application ID and the issuer allow-list are owner decisions. Add `<application ID>://auth/callback` to the issuer's redirect allow-list before testing on a device. Use a separate issuer project for staging and production, and a separate application ID for each. Real provider callbacks, cancellation and expired-session behavior on a physical Android device were **not** run. They are listed in the [owner actions](RELEASE-EVIDENCE.md#owner-actions-and-open-gates-for-connected-release).

The API selects its mode with `TEAMFLOW_RELEASE_IDENTITY` (`password` or `federated`, no default). A federated API also needs `TEAMFLOW_FEDERATION_ISSUER`, which is the project's `https://<project-ref>.supabase.co/auth/v1`. The app's build and the API must agree on which mode the environment uses. [Runtime example](../deploy/runtime.env.example) · [Infrastructure](INFRASTRUCTURE-AND-COST.md#neon-and-supabase-pilot-qualification)
