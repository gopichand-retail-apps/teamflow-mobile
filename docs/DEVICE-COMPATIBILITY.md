# Device compatibility

| Target | Intended support | Evidence |
| --- | --- | --- |
| Android emulator | SDK 58 targets Android 7+ with compile SDK 37 and target 36. QA uses an x86_64 API 35 Pixel 6 AVD. | [Release evidence](RELEASE-EVIDENCE.md) |
| Owner Android phone | Standard touch, keyboard and portrait workflow on eligible Android. | Device and version to be confirmed. |
| Compact handheld and tablet | Adaptive small-screen flow and optional wider details at 840 dp. Scanner and hardware wedge are outside the schedule workflow. | Device, text-scaling, keyboard and rotation runs pending. |
| iPhone/iPad | iOS/iPadOS 16.4+ per SDK 58. | Compatible Mac/Xcode and eligible simulator/device pending. |

Check screen readers, different font sizes, dark appearance, fresh install, restart, short network failure, sign-out and handover on each named device. [Expo SDK compatibility](https://docs.expo.dev/versions/v58.0.0/)
