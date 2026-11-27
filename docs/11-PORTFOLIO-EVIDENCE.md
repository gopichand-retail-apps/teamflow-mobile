# Portfolio evidence

TeamFlow is a portfolio learning project for building native workforce workflows. Its published shift is a committed local business record.

| Skill | Source and witness |
| --- | --- |
| React Native feature and state architecture | [Typed navigation and lifecycle](../src/App.tsx), [scope-bound session](../src/data/session.tsx), [virtualized agenda](../src/features/schedule.tsx). See [native evidence](RELEASE-EVIDENCE.md). |
| Modeling business time | [Time resolver](../src/domain/time.ts) and [tests](../tests/time.test.ts) for both DST transitions and offset selection. |
| PostgreSQL concurrency and authorization | [Schedule policies](../migrations/002_schedule_scope.sql) and [workflow test](../tests/workforce.test.ts) for simultaneous commits and separate scopes. |
| Persisted revision and replay | [Commands](../server/commands.ts), [revision transitions](../server/schedule.ts), [reconnection witness](06-TEST-AND-ACCEPTANCE.md). |

| Offline mobile durability | [Encrypted SQLite outbox](../src/data/clock-outbox.ts), [punch replay](../server/timeclock.ts), [review log](../server/clock-observations.ts). [Process-death and restore evidence](06-TEST-AND-ACCEPTANCE.md#tf-02-results-on-november-26-2026). |

Practice explaining these questions.

1. Why must the app preserve both the published revision and a supervisor's pending draft?
2. How do the employee lock and exclusion constraint interact when two locations publish a shift simultaneously?
3. Why is the elapsed duration of an 8-hour wall-clock window 7 or 9 hours around a DST transition?
4. What happens when a commit succeeds and the HTTP response is lost? Which parts survive a cold start?


For TF-03, explain how a correction can change the effective hours in revision 2 while revision 1 remains exportable. Trace the independent reviewer, the tenant and location scope, and the measurements from the integration test. [Timesheet test](../tests/timesheets.test.ts)


For TF-04, explain how a staff member can report work against an original revision after a supervisor has reassigned the task. Trace the encrypted capture, the server's previous-owner check, the unchanged current assignment and the supervisor decision. [Task test](../tests/tasks.test.ts) · [Android witness](RELEASE-EVIDENCE.md#android-task-witness)
