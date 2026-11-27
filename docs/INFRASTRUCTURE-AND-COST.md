# Infrastructure and cost

Operating budget for this slice is $0 incremental on existing local hardware.

| Resource | Allocation and controls | Official reference |
| --- | --- | --- |
| PostgreSQL on Windows | One dedicated loopback cluster on existing storage. The Windows test used the local 18.7 binaries from the embedded-postgres redistribution. No hosted DB allocation. | [PostgreSQL downloads](https://www.postgresql.org/download/windows/) · [Binary redistribution](https://github.com/leinelissen/embedded-postgres) |
| Node, npm and Expo | Local dependencies and Metro. Lockfile pins package integrity. Metro binds loopback. Expo telemetry and remote operation are disabled in the documented build workflow. | [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) |
| Android build and test | Existing Android SDK, locally installed CMake/JDK and emulator. No remote build quota. | [Expo local development](https://docs.expo.dev/get-started/set-up-your-environment/) |
| iOS | Local Mac and Xcode required for native verification. Windows can generate a JavaScript bundle. | [Apple development resources](https://developer.apple.com/help/account/basics/about-your-developer-account) |

References reviewed November 24, 2026. No provider accounts, billing settings, cards, cloud quotas, external delivery or paid fallbacks were allocated. Local packages may require registry access during installation. A future service needs verified billing linkage, commercial eligibility and enforceable capacity before use.
