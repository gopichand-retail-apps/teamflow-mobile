# User flows and UX

1. The administrator enters the owner-issued setup code and synthetic business, location and account information. The administrator can add locations, issue enrollment codes and manage memberships from Setup.
2. A supervisor joins with a scoped code, selects a location and staff member, enters local start/end dates and reviews the elapsed duration. Saving a draft opens Shift details. Publishing prompts for confirmation and waits for the server.
3. Staff sign in and open Today or Schedule. A changed publication shows the prior times in Shift details. A cancellation remains visible. A native back action from Shift details returns to the agenda.
4. A failed draft save retains the inputs. A publication conflict keeps the draft and its edit action available. If the service is unavailable when resuming the app, it hides protected data until session verification succeeds. Sign-out clears the session and the in-memory query cache.

5. Staff use Today → Timeclock to confirm clock-in or clock-out for the shown location. If the connection drops, the device stores the observation first and labels it Awaiting sync. Reconnect in the originating session to deliver it for review. A supervisor opens Clock review from the agenda, reads the original timestamp and discrepancy, and marks the observation reviewed with a reason.

[Annotated screens](SCREEN-DESIGN-SPEC.md) · [Manual witness](REAL-DATA-ONBOARDING.md)


## Tasks

Staff open Tasks from Today or Schedule. The list groups assignments by due date in their location timezone and shows priority and state. Task details include the assignee and current revision. Start requires a connection. Completion is saved to the authenticated staff member's device before delivery and appears as pending while offline. After reconnection, the app shows the confirmed task state or a completion report for supervisor review. The current assignment and the original report stay visible to their authorized principals.

Supervisors create a task with a location, staff member, due time and priority. The task menu supports edit, reassignment, cancellation and reopening at the appropriate state. Reasoned review records the resolution of a prior assignee's delayed completion. [Task contract](04-DATA-AND-API-CONTRACTS.md#tasks)
