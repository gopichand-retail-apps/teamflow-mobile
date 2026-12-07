# TeamFlow production implementation instructions

Edition 4 · November 28, 2026 · Existing repository

Read this file together with the complete [repository instructions](AGENTS.md), the [approved mobile V3 specification](01_REACT_NATIVE_TEAMFLOW.md) and [current release evidence](docs/RELEASE-EVIDENCE.md). The V3 design is approved. These instructions govern production preparation in this checkout. Existing local-only and synthetic safeguards continue to govern IT. No cloud or store release is evidenced by this handoff.

**Current ownership.** React Native/Expo, TypeScript API and PostgreSQL. TeamFlow owns employment membership, schedules, time, independent review and tasks.

**Start here.** Fix the approval of incomplete weeks. Verify the reviewed behavior against the current source and carry accepted changes forward. The production work orders supplement the remaining V3 requirements.

## 1. Offline hours

Trace server/clock-observations.ts, server/timesheet-store.ts and server/timesheet-corrections.ts. Model each offline pair as awaiting reconciliation, independently accepted with a linked interval, or excluded with a reason. Keep captured observations immutable. Commit the decision, interval, receipt and audit atomically. Block approval while relevant work is unresolved. Reopen or supersede an already approved week through a reviewed revision.

**Acceptance.** Two online hours plus three independently accepted offline hours produce five approved hours exactly once after retries and restart. Rejection preserves the reason and the two-hour total. Self-review and cross-site approval fail.

## 2. Upcoming shift

In src/features/schedule.tsx and server/schedule.ts move the next-published-shift selection into a scoped query using the store timezone and the end instant.

**Acceptance.** Thirty canceled shifts before a valid published shift do not hide it on Today. Verify an overnight shift and DST boundary.

## 3. Hosted pilot

Candidate: dedicated Neon PostgreSQL plus a Cloudflare HTTPS Worker after compatibility proof. Verify btree_gist, exclusion constraints, row policies, transaction-local scope, locks and least-privilege runtime and migration roles on the chosen target. Existing scrypt login and local bootstrap require an explicit hosted identity/enrollment design. Keep the existing loopback profile.

**Acceptance.** Two reviewers racing cannot approve twice. Cold compute wake and a lost reply preserve the original receipt. Verify role revocation on a physical Android device. Obtain operator decisions on employee notice, corrections, retention and access before real shifts.

## Android release identity

Current configured package: `com.localportfolio.teamflow.dev`. Both app.json and the current Android module select the development ID. The native release build type selects debug signing. Make the release Expo profile and native build agree. Compare the release bundle package, versionCode and signer fingerprint with the owner-approved Play record before upload.

## Rules for implementation and release

1. Start with the first open work order. Check the current checkout, current main where configured, existing docs and tests. Reproduce the case with synthetic data and record the revision. Add the narrow regression and implement through the normal mobile UI, API and database where applicable. Preserve existing IDs and user records. Continue independent local work while an external step is pending.
2. Keep local IT on loopback with synthetic data and isolated per-app databases. Keep development package IDs, credentials and endpoints separate from staging and production. Hosted services need an explicit release profile, TLS and validated origins. Mobile packages carry public configuration only. Keep database, service-role and upload credentials in protected stores.
3. For connected apps the API owns authorization and storage. Verify the current actor, business, site and role on reads, writes, exports and replay. Bind retries to one operation, preserve receipts, and resolve uncertain results before a new economic or business action. Prove concurrency on the real storage engine. Use additive versioned migrations, compatible old and new clients, count/total reconciliation and a tested rollback or forward recovery.
4. Keep incremental spend at $0. Confirm actual plan, account-wide usage and quotas, region, commercial eligibility, storage/egress, mail and backup costs before using a hosted resource. Measure busy-hour requests, CPU, database statements and cold starts. State how the UI behaves at quota exhaustion. No paid fallback, trial, purchase or existing project reuse without separate authority. Vercel Hobby is for eligible personal/noncommercial use. Neon is a PostgreSQL candidate. Supabase is optional for identity or a selected database. Cloudflare is a candidate for public static pages and compatible HTTPS APIs. The offline edition needs only the services required by its work orders.
5. When using Workers, adapt the HTTP entry point and verify Node APIs, crypto, connection lifetime, transaction pinning and CPU in the target runtime. Server-side node:sqlite disk files, native addons, process-local locks and in-memory queues require explicit alternatives before hosting. Disable cache for authorization and authoritative reads. If using managed identity, validate issuer, signature, audience and expiry, map stable subjects to staff membership and test revocation. Preserve the existing workflow if a provider fails qualification.
6. Prove recovery with an encrypted backup or explicit private-device export, a restore into a clean target, and measured data loss and recovery time against agreed objectives. Designate an operations owner and support contact. Provide redacted monitoring for errors, slow requests, quotas and anomalous business outcomes, retention/deletion rules and a rollback procedure.
7. For Android, prepare an owner-approved permanent package ID, monotonic versionCode, signed release AAB, protected upload key, Play App Signing, build provenance and SHA-256. Inspect release permissions and bundled SDKs. Verify ARM64, applicable 16 KB compatibility, install and upgrade from the intended track on a physical phone, offline/reconnect, accessibility and the app's main workflow. Check the current target API (phone submissions require API 36+ as of November 28, 2026). iOS needs its own Mac/Xcode build, Apple signing and device verification.
8. Prepare the privacy policy and support URLs, accurate Data safety declarations including SDKs, app access for reviewers, content rating, audience, screenshots and account/data deletion in-app and on the web where Google requires it. Select public or managed-private distribution to match the intended users. Use test tracks and genuine testers. For applicable newer personal accounts, confirm 12 testers continuously opted into closed testing for 14 days, then apply for production access. Watch vitals and domain failures after rollout. Prepare a halt and a higher-version corrective release.
9. Update the existing docs/RELEASE-EVIDENCE.md with the source revision, exact commands, environment, test dataset, artifact digest, pass/fail/skipped results and ownership of open items. Report local verification, hosted staging, Play test track and production separately. In this assignment, prepare a reviewable manifest, migration, cost estimate and rollout plan. Obtain scoped authorization for external resource creation, deployment, account/project changes, signing-key custody, real data, Play uploads and publication. Keep working on authorized local fixes.

## Provider and distribution references

[Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Hyperdrive](https://developers.cloudflare.com/hyperdrive/platform/pricing/) · [Neon pricing](https://neon.com/pricing) · [Supabase pricing](https://supabase.com/pricing) · [Vercel Hobby terms](https://vercel.com/legal/terms) · [Play testing](https://support.google.com/googleplay/android-developer/answer/14151465) · [target API](https://support.google.com/googleplay/android-developer/answer/11926878) · [page sizes](https://developer.android.com/guide/practices/page-sizes) · [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756) · [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) · [deletion](https://support.google.com/googleplay/android-developer/answer/13327111)
