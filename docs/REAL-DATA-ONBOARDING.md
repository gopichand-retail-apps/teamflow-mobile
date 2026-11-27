# Synthetic onboarding and witness

1. Start the dedicated empty database and API as described in the [README](../README.md). Generate a local one-time setup code using `npm.cmd run bootstrap`.
2. In the native client choose **Set up a business**. Enter an invented business and handle, for example `Example North` and `example-north`, plus a location and IANA timezone such as `America/Chicago`. Enter your synthetic administrator handle and a unique passphrase.
3. In Setup select the location and **Staff**, then create an enrollment code. Copy it locally or hand it to the intended synthetic tester. Repeat for **Supervisor**. Use **Join a business** for each account, with a distinct handle. Keep codes and passwords out of screenshots and logs.
4. Sign in as supervisor and choose **New shift**. Select the enrolled staff member. Set start to 22:00 tonight and end to 06:00 tomorrow in the selected timezone. Save the draft, verify its duration, open its details and publish.
5. Sign in as the assignee from a separate session. Open the relevant week and compare the published revision. Another staff account should see an empty agenda. Create and try to publish an overlapping shift for the same member at another authorized location. Check that the draft remains in place.
6. Cold-start the client, sign in again if needed, and confirm the same committed shift and revision. Revise and republish to see old and current times. Sign out to return to the account entry screen.

After staff sign in, use Today → Timeclock to record an online punch. Use an invented reason for an unscheduled punch. With the API unavailable, capture the offline pair and reconnect in the same account. The supervisor opens Clock review, reads the discrepancy and marks it reviewed with a reason. [Clock contract](04-DATA-AND-API-CONTRACTS.md#timeclock)

The app stores authoritative records in the dedicated PostgreSQL directory. Local synthetic provisioning is the only operational onboarding in this slice. Business imports, employee-record access and external identity are pending owner decisions.
