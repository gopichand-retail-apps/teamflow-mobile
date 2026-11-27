# Screen design

[Flows](02-USER-FLOWS-AND-UX.md) describe interaction order. All copy comes from [teamflow.model.json](../public/teamflow.model.json). Time formatting uses system locale and the shift's IANA zone.

| Screen | Compact layout and key interaction | States and adaptation |
| --- | --- | --- |
| Sign-in / join / bootstrap | Local workspace label → heading → segmented forms → one submit → join/setup links | Fields are labeled and scroll with the keyboard. Preserve valid input through validation and service errors. |
| Setup | Business heading → account/refresh → add location → select location → enroll → membership access | At 840 dp and moderate scaling, locations and enrollment/memberships sit in separate columns. Code is selectable and dismissible. |
| Today | Business → greeting → schedule/account controls → next published shift → location context | An empty state explains the schedule window. On denial or network error, replace protected content with a recovery action. |
| Schedule | Business → agenda → role actions → week controls → vertical shift rail | Virtualized rows and explicit pagination. Row includes role-scoped revision, location, time and textual status. Refresh retries the query. |
| Shift details | Revision → location and assignee → current time panel → previous publication → role actions | At 840 dp and moderate scaling, previous and current time panels sit side by side. Publish/cancel confirmations use native dialogs. |
| Shift editor | Location → staff → timezone → local date/time fields → offset choices → elapsed preview → save | Repeated hours expose explicit offset buttons. Input uses a typed format. Preserve the form on overlap/stale/service errors. |
| Timeclock | Today → confirmed state → location and optional reason → one clock action | Offline confirmation labels device observations, shows queued captures and lets the same account sync. |
| Clock review | Supervisor Schedule → worklist → capture, discrepancy, and review reason | Preserve the capture and show the new decision without changing hours. |
| Timesheets | Week form or scoped list → revision details → review or approved CSV preview | Staff submit Monday-start weeks, supervisors use a reasoned decision, administrators see approved revisions. Corrections expose original and effective times. |
| Account | Identity and business → sign-out action | Confirm sign-out, report unconfirmed server revocation and offer local credential removal. |

Theme uses indigo #3730A3, dark surface #151728, lavender highlights, text labels for success/warning/cancellation and nominal 48-unit controls. Text scales with the OS. Compact views use one column and wrap action groups. Local phase compares the approved vertical agenda with a denser two-pane schedule. The agenda keeps role actions and date ranges legible on handsets. Wide screens use two panels only for comparison and setup.

Platform references reviewed November 24, 2026. Native stack navigation and Expo device setup informed the shell. Android's adaptive layouts informed wrapping and width thresholds. [React Navigation](https://reactnavigation.org/docs/getting-started/) · [Expo setup](https://docs.expo.dev/get-started/set-up-your-environment/) · [Android adaptation](https://developer.android.com/design/ui/mobile/guides/layout-and-content/adapt-layout)
