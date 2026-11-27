# Product requirements

TF-01, the first P0 slice, gives a synthetic local business an administrator, a location-scoped supervisor and a staff account. The supervisor publishes an overnight shift and the staff member sees the committed version after sign-in or refresh. A failed publication keeps the draft available for correction.

| ID | Approved scope | First-slice delivery |
| --- | --- | --- |
| TF-01 | Set up roles, schedule, publish and show corrections/history | Bootstrap, location management, enrollment, revocation, scoped schedule and versioned draft/publish/cancel |
| TF-02 | Clock action, server receipt, durable offline observations and corrections | Server-confirmed punches, encrypted Android capture and separate supervisor review. Effective-time corrections remain with TF-03. |
| TF-03 | Timesheet submission, independent review and CSV | Weekly snapshots, independent decisions, bounded corrections, reapproval and CSV. |
| TF-04 | Tasks, reassignment and reconciliation | Location-scoped task assignment, versioned transitions and encrypted offline completions with supervisor review. |
| TF-05 | Native lifecycle, refresh, optional reminders and handover | Foreground revalidation, refresh and logout in this slice. Reminders and offline handover are future work. |

A draft can overlap another draft. A published shift may touch the endpoint of an adjacent shift. Conflicting published intervals for one person within a business are refused across all locations. The schedule displays the last visible publication until the next publication or cancellation commits. [Requirements matrix](REQUIREMENTS-TRACEABILITY.md)
