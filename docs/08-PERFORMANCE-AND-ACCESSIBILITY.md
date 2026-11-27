# Performance and accessibility

Schedule reads are bounded to 63 days and 30 shifts per response. The native agenda uses FlatList and retains at most five fetched pages in its in-memory query view. Network reads time out after 5.5 seconds. The API uses bounded JSON, a six-connection pool and limited concurrent password work. Capacity and query-plan evaluation for 1,000 shifts remain unmeasured.

Native controls have visible labels, heading roles, feedback announcements and 48-unit intended touch targets. There are light and dark palettes. Native text scaling and flow layouts are enabled. Shift timestamps show the time zone and offset. No location, contact, scanner or reminder permission is required for the available flow. The compact and tablet targets are documented in the [screen design](SCREEN-DESIGN-SPEC.md).

Calculated palette contrast for tested solid foreground/background pairs was at least 6.64:1 for normal, muted, primary-action and status text. The final control outlines measure at least 3.24:1 against the light surfaces and 3.46:1 against the dark surfaces checked, including the selected button fill. These are token measurements.

The Android clock-in action and confirmation were checked at 320 dp, 200% text and dark appearance on the API 35 emulator. TalkBack, VoiceOver, tablet, rotation and coverage of the rest of the screens remain pending. The proposed p95 clock-feedback budget belongs to TF-02. [Device evidence](DEVICE-COMPATIBILITY.md)
