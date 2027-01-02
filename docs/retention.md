# Owner preview retention

The owner selected these targets on 19 December 2026 and updated the Neon policy on 30 December 2026. They guide implementation and testing. Full deletion automation, backup lifecycle verification and published privacy terms remain open. This document authorizes no production purge.

A day is 24 hours measured in UTC. Compute each deadline from the event below. Reading, exporting or restoring a record never restarts its clock. Apply the shortest relevant deadline to each field. Keep short-lived secrets out of audit records.

| Class and purpose | Clock and target | Removal |
| --- | --- | --- |
| Request logs, queue measurements, delivery diagnostics, rate and installation budgets, execution usage and dispatch measurements for troubleshooting and capacity | **14 days** from observation, or sooner when the counter window ends and reconciliation is complete | Delete raw entries and expired buckets. Retain only anonymous totals within the reporting window. |
| Completed research, check steps, adapter output, outbox payloads, webhook bodies and provider responses for delivery and support | **14 days** from terminal status or receipt for incoming data | Delete content and transport metadata. Split out minimal audit facts before removing dependent rows. Avoid collecting provider bodies when normalized facts suffice. |
| Account identifiers, agent profiles, organization settings, team memberships, GitHub bindings, event and connection configuration for active service | While required for active service, then **14 days** from closure, removal or disconnection | Revoke immediately. Delete personal fields and unused links, preserving only references required by unexpired evidence. Archiving disables use and starts the clock for obsolete configuration. |
| Challenges, setup nonces, invites, transfers, codes, tokens, sessions, private credentials and passkeys for authentication | Enforce expiry or revocation immediately. Remove disposable proofs within **14 days** of expiry at the latest. Remove retired private credentials as soon as the operation ends. | Invalidate derived access first. Remove token and code rows before their parent. Clear browser sessions on sign-out. Never include secret material in export or audit output. |
| Consent, withdrawals, recovery, dispatch stop and resume records, team history, key versions, decisions, proposals, action attempts, transitions, receipts, reviews, verification results and qualification evidence for accountability | **30 days** from the recorded event, or final resolution for outstanding work | Remove evidence and dependent references in order. Use only necessary IDs, public key versions, outcomes, timestamps and digests. Remove operational content on its shorter schedule. |
| Onleash-managed backup archives, snapshots, recovery copies and associated per-copy recovery material for restoration | **7 days** from backup creation, including copies made later | Expire all copies and their individual recovery material. Do not destroy shared live keys. Record expiry confirmation without key values. |

## Exceptions and restoration

- Never delete the only record preventing a revoked identity, removed member, claimed operation or provider delivery from being accepted again. Keep a minimal suppression marker while the protected account, grant or replay risk remains. Review the need every 14 days and remove it as soon as the underlying risk ends.
- Preserve unresolved effects and disputed actions until reconciliation closes. Record the responsible operator, reason, affected IDs, review date and release time for a hold. Review every 14 days. On release, apply the original deadlines to already expired material. Do not extend unrelated records.
- On a verified deletion request, revoke access and stop optional processing immediately. Delete scoped records within the applicable limit. Record exceptions and remaining backup expiry. Never cascade through another workspace's records.
- Onleash-managed backups can outlive live deletion by up to seven days. Neon internal storage versions follow the separate policy below. Restore into isolation with dispatch disabled. Reapply revocations, deletion requests and expired deadlines before restoring access. Check counts and unresolved operations using the [restore procedure](local-operations.md). Keep a minimal deletion record until every affected backup has expired.
- Downloaded files, public chain records and GitHub posts are outside database cleanup. Explain their separate control to the owner. Never promise removal of public history.

## Custom roles

Active custom role definitions are workspace configuration. Removing a membership removes its assignment. Archival deletes the definitions. Before and after permission snapshots are part of the team history record and expire with it. Avoid personal identifiers in role names.

## Workspace notification preferences

[Quota alerts](workspace-notifications.md) store a topic, workspace reference, destination digest and consent time while enabled. A pending delivery has an opaque reference, attempt count and retry deadline. A successful delivery clears these fields. Scheduled cleanup clears expired delivery fields after the UTC reset. Unsubscribe, ownership removal and archival delete the preference and pending delivery together. Receivers manage any copies already delivered. Remove obsolete routing settings from both services when retiring the integration.

## Batch limits

[Scheduled cleanup](../apps/api/src/database.ts) accepts 1 to 1,000 rows per collection, with a default of 1,000. The operator batches below accept 1 to 500 per collection and default to a preview of 100. Individual collections can impose a smaller limit. Cascading deletions can affect additional rows. [Input checks](../apps/api/test/retention-options.test.ts) reject null, fractional and oversized limits before SQL runs. Applying a maintenance batch requires explicit hold clearance.

## Operator command

Build the API with `pnpm --filter @leash/api build` after building its workspace dependencies. In an isolated operator session, supply `RETENTION_DATABASE_URL` and `RETENTION_DATABASE_SCHEMA` from the approved maintenance configuration. Keep maintenance credentials out of application and worker environments. The [command](../apps/api/src/cli.ts) requires both values. Before preview or apply, it verifies the selected schema and compares every migration version and checksum with the bundled ledger. It has no fallback to the API connection.

From the repository root, run `node apps/api/dist/cli.js retention overview WORKSPACE_ID` with a workspace UUID to preview all workspace-only collections. The [overview](../apps/api/src/retention-command.ts) rejects apply flags and unknown workspaces. It returns counts for one batch of each collection, with no names or identifiers. The queries run in separate transactions, so the counts can change during inspection. For other scopes, use these read-only previews with UUIDs.

| Arguments following `retention` | Counts returned |
| --- | --- |
| `overview account ACCOUNT_ID` | Sign-in restrictions, released markers and recovery maintenance |
| `overview agent ACCOUNT_ID AGENT_ID` | Profile, audit history and retired keys for the named account's agent |
| `overview connections WORKSPACE_ID ACCOUNT_ID AGENT_ID` | Receipts, actions, jobs, decisions, connection history and grants for this agent in one workspace |
| `dispatch global` | Global dispatch history |

Review each affected collection and its holds separately. A dependent record may become eligible after an earlier batch completes. Repeat the preview before deciding what to clear next.

From the repository root, preview a single collection with `node apps/api/dist/cli.js retention COLLECTION SCOPE`. Replace COLLECTION with one name below. Replace SCOPE with the listed arguments in order. Use UUIDs for IDs. Only dispatch accepts the literal `global`.

| Collection | Scope arguments | Required suffix for a reviewed deletion |
| --- | --- | --- |
| usage, team, deliveries, webhook-targets, research, qualification, dispatch, controls, events, checks, final-reports, request-content, refresh-keys, consents, bindings, archives, participant-github, approval-setup, approval-history | workspace ID | `--apply --workspace-cleared` |
| dispatch | `global` | `--apply --global-cleared` |
| receipts, actions, jobs, decisions, connections, grants | workspace ID, account ID, agent ID | `--apply --workspace-cleared --agent-cleared` |
| agent, profiles, keys | account ID, agent ID | `--apply --agent-cleared` |
| recovery | account ID | `--apply --account-cleared` |

Review outstanding holds and the target environment before using a suffix. The flags record the operator's decision for this invocation only. They do not check an external case system. Each call processes one bounded batch. Preview again after applying and after locks clear. Counts can change between preview and apply. Zero candidates can also mean a scope has no matching records. Follow the dependency order below and retain only sanitized counts and the private review reference.

On 23 December 2026, a compiled [retention command](../apps/api/src/retention-command.ts) rehearsal in a disposable schema previewed one old global dispatch pair, rejected workspace clearance, removed the pair after global clearance, returned zero on repeat and preserved the current stop. A missing schema failed closed. The [platform](../apps/api/test/platform-workflows.test.ts) and [qualification](../apps/api/test/qualification-retention.test.ts) fixtures cover the maintenance collections. No schedule or hosted purge was enabled.

## Archived workspace settings

The workspace `archives` command [replaces the workspace name](../apps/api/src/archive-retention.ts) with "Archived workspace" and the first eight characters of its ID after 336 hours of archive. It removes admin and member relationships in bounded batches. Owners keep read-only access to remaining history. Disabling a workspace without archiving it does not start this clock.

The [archive fixture](../apps/api/test/platform-workflows.test.ts) checks age, locking, owner access and a separate workspace. A pending setup or transfer protects a related membership from cascading deletion. Run the dedicated expiry routines first, then preview again. Team history follows its separate evidence window.

## Workspace maintenance rehearsal

The [team retention batch](../apps/api/src/team-retention.ts) defaults to a count-only preview. It considers invitations and transfers 336 hours after expiry and team history 720 hours after creation. Each transaction targets one workspace, at most 100 invitations and 100 history entries by default, plus one transfer. The maximum per collection is 500. An apply call requires explicit confirmation that no hold applies. Locked candidates are skipped. Repeat the preview after outstanding transactions finish.

The [disposable test](../apps/api/test/platform-workflows.test.ts) checks a second workspace, active and expired records, rollback on a foreign-key conflict and preservation of membership and revocation state. No scheduler or public endpoint invokes this function. Hold review and restricted maintenance credentials must be in place before live use. Other data classes remain pending.

## Research result maintenance

[Research retention](../apps/api/src/research-retention.ts) previews counts for one workspace. Apply requires an explicit hold clearance and database privileges to insert and delete research evidence. The application role has read access only to that evidence. No scheduled job or API route applies this maintenance.

Each batch considers up to 100 finished result payloads and 100 expired evidence records by default, with a maximum of 500 per collection. Apply skips locked jobs. At 336 hours from completion the transaction clears the result and keeps only a job reference, verification flag, fixed outcome category and validated runtime label. At 720 hours it removes those facts. Late cleanup skips copying already expired evidence. Jobs with no finish time require investigation. This step leaves job metadata, decisions, error codes and execution records in place. Their cleanup and backup expiry still require separate verification.

## Delivered webhook maintenance

[Migration 0031](../apps/api/migrations/0031_delivery_completion.sql) records successful delivery separately from backoff scheduling. For pre-migration delivered rows it uses the later of creation and the final scheduled retry time as a conservative upper bound on acknowledgement. New acknowledgements record the database clock when the state changes to delivered.

[Delivery retention](../apps/api/src/delivery-retention.ts) counts eligible deliveries for one workspace by default. A batch with confirmed hold clearance clears the signed envelope, destination, attempts, status and retry metadata at 336 hours from delivery. It preserves the delivery ID, request and run references, terminal state and timestamps needed to prevent duplicates. The database rejects changes to an expired delivery marker. A marker remains while its source run could be replayed. Locked rows are skipped, and a repeated batch does no additional work. Dead or in-flight deliveries remain available for reconciliation.

Run `webhook-targets` after `deliveries` to clear the optional destination from the original request. The workspace batch waits until the deadline, setup expiry and every completed or failed run are at least 336 hours old. Provisioning requests, active or undated runs and any delivery without a settled, expired marker prevent cleanup. Requests that never produced a delivery can still qualify. The original scope digest and idempotency key remain available for consent verification and replay handling.

The [PostgreSQL fixtures](../apps/api/test/delivery-retention.test.ts) verify old and fresh records, a locked candidate, another workspace, held records, repeat execution and foreign-key preservation. The [migration fixture](../apps/api/test/migrations.test.ts) verifies the historical acknowledgement backfill and a new successful state transition. The [source report](#final-qualification-reports) has its own maintenance pass. Request metadata, unresolved deliveries and backups need separate review. This maintenance is not currently scheduled or exposed to API callers.

## Expired participant proofs and rate windows

[Migration 0032](../apps/api/migrations/0032_expired_proofs.sql) indexes participant challenge expiry and rate bucket windows. The existing scheduled [credential cleanup](../apps/api/src/database.ts) now deletes participant wallet and agent challenge proofs one hour after expiry, regardless of consumption, in oldest-first bounded batches. IDs in request history and normalized verification outcomes remain available. Fresh challenges and the one-hour grace period remain intact. For rate windows, cleanup skips rows locked by concurrent requests, preserving the count when a stale bucket is refreshed.

Scheduled cleanup also skips locked GitHub setup records, sign-in challenges, dashboard sessions, runtime tokens, authorization codes and connection sessions. Each batch selects the oldest eligible unlocked rows first. A skipped code continues to protect its parent session until a later pass removes it. Refresh the [worker grants](../scripts/service-grants.sql) transactionally before upgrading a split service. The expiry column grant supports row locks. A statement trigger rejects worker updates, and dedicated worker readiness checks for that guard and the required permissions.

[API](../apps/api/test/api.test.ts), [platform](../apps/api/test/platform.test.ts) and [restricted role](../apps/api/test/privileges.test.ts) fixtures verify eligible proof deletion, request history preservation, bounded repeat execution, active rate counters and permission in both local and hosted grant configurations. These are local database results. Hosted migration and scheduled cleanup verification remain pending.

## Approval setup

The workspace command `approval-setup` removes unused publication and account policy challenges and redundant setup copies. The setup window, challenge and last update must each be at least 336 hours past expiry or completion. [Maintenance](../apps/api/src/qualification-retention.ts) verifies the challenge request, organization and purpose. It skips signed setup records unless the matching observation contains exactly the same data.

The [fixture](../apps/api/test/qualification-retention.test.ts) covers a missing observation, mismatched signatures, locked requests, a second workspace and repeated cleanup. Signed observations and transaction journals remain available for reconciliation.

## Approval history

Run `approval-history` after `approval-setup` and before `consents`. [Maintenance](../apps/api/src/qualification-retention.ts) applies the same 720-hour request, consent, run and delivery checks as consent cleanup. It keeps withdrawals and requests with remaining approval setup records. Both the observation and its challenge expiry must be at least 720 hours old.

Only publication and account policy observations qualify. The stored request, workspace, purpose and operator must match. The signature field must contain a nonempty string and the acceptance time must fall inside the challenge window. These checks select records for expiry and do not authenticate a signature. The [fixture](../apps/api/test/qualification-retention.test.ts) verifies the cleanup order and preservation of locked, recent, mismatched, withdrawn, unfamiliar and foreign records.

## Expired consent proofs

Run `consents` after delivery, approval setup and approval history cleanup. The [workspace batch](../apps/api/src/qualification-retention.ts) deletes an unrevoked consent record only when consent expiry, setup expiry, the request deadline and all terminal run and delivery times are at least 720 hours old. The request and its scope digest remain. Withdrawal markers, approval steps and observations, provisioning, undated or active runs, and unsettled or unredacted deliveries block deletion.

The [fixture](../apps/api/test/qualification-retention.test.ts) verifies the expiry boundary, workspace scope, hold clearance, locked proofs, repeat execution and preservation of withdrawals and approval evidence.

## Participant GitHub records

The workspace command `participant-github` [cleans up participant verification](../apps/api/src/participant-github-retention.ts). A used nonce expires 336 hours after the later of its use and setup expiry. A verified installation can support refreshes beyond setup. Its removal requires 336 hours since verification, setup expiry, the request deadline and the last completed check. An active or undated run or an unresolved webhook delivery protects the installation.

The [PostgreSQL fixture](../apps/api/test/qualification-retention.test.ts) checks the time boundary, workspace isolation, fresh nonces, locks and repeat execution. A foreign-key failure rolls back both collections. Workspace bindings, provider installations and the original request are unaffected.

## GitHub binding cleanup

Archiving a workspace clears pending GitHub setup and revokes its active binding in the archive transaction. The installation can then go through verification and consent in a new workspace. Nothing is uninstalled at GitHub.

For older archives, preview `bindings` with the workspace ID. [Binding maintenance](../apps/api/src/binding-retention.ts) releases a live installation only if the workspace has an archive timestamp. Revocation starts the retention clock. Unreferenced legacy bindings without recorded authorization expire after 336 hours. Bindings with an authorizing subject retain consent evidence for 720 hours. A proposal referencing a binding protects it until action cleanup. For legacy proposals without a binding UUID, the app and installation IDs protect matching records in the same workspace.

The [PostgreSQL tests](../apps/api/test/platform-workflows.test.ts) verify archive confirmation, installation reuse, workspace isolation, lock handling and both expiry windows. Provider budgets and webhook replay markers remain separate.

## GitHub installation budgets

[Migration 0034](../apps/api/migrations/0034_budget_expiry.sql) indexes installation request windows. Reapply the runtime grants after migration and before starting the new cleanup worker. [Scheduled cleanup](../apps/api/src/database.ts) removes windows at 336 hours in bounded, oldest-first batches. Installation IDs span workspaces, so rebinding never clears a budget. Cleanup skips locked rows and preserves active provider cooldowns even after the window expires. A [late response](../apps/api/src/services/actions/budget.ts) restores a missing cooldown and never shortens an existing one.

[Concurrency tests](../apps/api/test/platform.test.ts) and [runtime grants](../apps/api/test/privileges.test.ts) cover disposable PostgreSQL. Hosted rollout and backup expiry remain unverified.

## First-day workspace onboarding

An operator can run [onboarding.sql](../scripts/onboarding.sql) as a single read-only query with the [local snapshot command](worker-operations.md#start-and-check), substituting the script name. Use a restricted reader with a statement timeout for an authorized environment. Keep results private, particularly for small groups. The report creates no analytics records. Discard the output after inspection.

The unit is a workspace, including API-created workspaces. The query counts workspaces aged at least 24 hours and less than 336 hours. It reads existing creation times and joins on workspace and event IDs. Each workspace contributes once to `started` and one first-day outcome.

- `no_event` means no event was created in the first 24 hours.
- `no_connection` means an event was created but no agent connected to a qualifying event within those same 24 hours.
- `connected` means at least one such connection was granted. Later revocation does not undo completion.

Divide `connected` by `started` for completion. An empty cohort has no rate. These counts measure setup through consent. They cannot measure visitors before workspace creation, explain why someone stopped, or establish successful execution.

## Execution charges

[Migration 0035](../apps/api/migrations/0035_usage_retention.sql) protects the charge ledger from updates. Deletion requires a workspace selected inside the transaction, a charge at least 336 hours old and a matching terminal operation of the same kind. Unknown, running and missing operations stay protected. [Migration 0038](#manual-reviews) adds an exception for resolved manual reviews after their evidence window. A review record alone does not change the action state.

[Operator maintenance](../apps/api/src/usage-retention.ts) previews one workspace, with a default batch of 100 and a maximum of 500. Apply requires explicit hold clearance and a maintenance login with row-lock and deletion rights. Keep deletion rights away from both runtime logins. Recheck skipped locks on later runs. This batch is not scheduled or exposed through HTTP.

[Disposable fixtures](../apps/api/test/platform-workflows.test.ts) cover locked charges, fresh and expired work, another workspace, hold checks, rollback and repeat execution. Operation records, transitions and receipts survive charge cleanup. The staging rehearsal applied and replayed the migration on an empty workspace inventory. No hosted cleanup ran.

## Research grant rehearsal

On 23 December 2026 the [end-to-end fixture](../apps/api/test/platform-workflows.test.ts) used one agent with two independent workspace grants and a simulated research runtime. It completed a job, aged its records and confirmed that early attempts to remove the job, decision, grant and event did nothing.

For an eligible closed grant, follow this order. Preview each collection and check the relevant holds before applying a batch.

1. Let scheduled credential cleanup remove expired tokens and handoff codes.
2. Run `usage` and `research` for the workspace. Check for outstanding evidence and charges.
3. Run `jobs`, `decisions`, `connections` and `grants` with the workspace, account and agent IDs. If the grant also authorized GitHub operations, complete [action cleanup](#terminal-github-actions) before decisions.
4. Run `events` for the workspace only after all grants and setup sessions have cleared.

The second pass removed no additional grants or events. The expired credential could no longer submit work. The same agent completed a fresh job in the other workspace. The fixture used disposable data and made no provider requests.

## Verification status

The [worker cleanup](../apps/api/src/database.ts) already removes selected expired authentication records after a one-hour grace period and clears old rate buckets in batches. Runtime permissions protect append-only evidence. Disposable PostgreSQL fixtures exercise bounded maintenance, foreign-key safety, tenant isolation, hold behavior and repeat execution. Local archive expiry is tested separately. Hosted backup expiry, recurring suppression reviews, unresolved cases and retention of request metadata still need verification. No hosted maintenance schedule is enabled.

## Disabled agent profiles

Use `profiles` with an account ID and agent ID. After 336 hours of permanent disablement, [profile maintenance](../apps/api/src/profile-retention.ts) replaces the name with "Deleted agent" and clears the description and endpoint. Pausing does not start this clock. Locked profiles, unfinished jobs, outstanding actions and unresolved manual reviews are skipped. Account deletion already clears these fields immediately.

The disabled identity, registration record and key history remain to prevent accidental reactivation and key reuse. [Tests](../apps/api/test/platform-workflows.test.ts) cover both sides of the time limit, hold review, scope, locking, outstanding work and repeated registration.

## Agent lifecycle history

[Agent audit maintenance](../apps/api/src/agent-audit-retention.ts) previews one owner and agent pair. The default limit is 100 events and the maximum is 500. Before applying, review holds across every workspace linked to the agent. Apply requires explicit clearance and maintenance access. Locked rows wait for a later batch.

Registration, key rotation, pause, resume, enable and disable events become eligible after 720 hours. An unresolved job or action freezes the agent's history. For changes during work, the resolution must also be at least 720 hours old. Missing finish times or missing matching action transitions keep affected events. [Connection history](#closed-grant-history) requires separate workspace review. Unknown event types remain untouched. This does not remove agents, public keys, connections or action evidence.

[Disposable tests](../apps/api/test/platform-workflows.test.ts) cover owner and agent isolation, locks, holds, disputed actions and completion deadlines. No runtime schedule or route applies this batch.

## Retired agent keys

[Migration 0039](../apps/api/migrations/0039_retired_keys.sql) fingerprints existing key versions and builds a unique index. Measure the backfill and table lock on a representative copy before rollout. Apply the migration before starting the matching API.

1. Preview `retention keys <account-id> <agent-id>` with the maintenance role.
2. Review holds across every workspace using this agent. Preserve any keys still required to verify evidence. If cleared, repeat with `--apply --agent-cleared`.
3. Preview again after any concurrent rotations finish. The [bounded job](../apps/api/src/key-retention.ts) skips locked rows. A zero count can also mean that work still needs resolution.

After 720 hours, eligible retired versions lose their key material, dates and agent reference. Outstanding jobs and actions that predate retirement keep their keys through the resolution window. Current keys remain intact. A unique fingerprint prevents reuse during registration and rotation. The [platform fixture](../apps/api/test/platform.test.ts) checks isolation, retries, lock contention and reuse denial. The [privilege fixture](../apps/api/test/privileges.test.ts) confirms that runtime roles can rotate keys and cannot clear history.

## Account suppression review

Every 14 days, review each account in the private closure or recovery register. In the [operator session](#operator-command) run `node apps/api/dist/cli.js retention suppression-review ACCOUNT_ID` with its UUID. This read-only command rejects apply flags and unknown accounts. It returns four counts from a single database snapshot.

| Count | What to review |
| --- | --- |
| `retiredIdentities` | Provider identity markers for accounts closed at least 336 hours ago. Check that registration replay remains a risk. |
| `releasedIdentities` | Registration releases at least 336 hours old, including records whose case and operator fields have expired. Check that the replay boundary remains necessary. |
| `disabledMethods` | Disabled sign-in methods at least 336 hours old. Refused recovery attempts are excluded. |
| `providerSuspensions` | Confirmed provider restrictions at least 336 hours old. Match them to the original private incident. |
| `unexpectedIdentities` | Identity entries outside the expected digest format on a closed account, even before 336 hours. Investigate immediately without copying values into reports. |

Counts can overlap. A single person can have multiple records. A marker stays visible on repeated checks. Record the decision, operator, reason and next review date in the private register. The [review command](../apps/api/src/recovery-retention.ts) does not schedule reminders, record decisions or remove markers. The [fixture](../apps/api/test/recovery.test.ts) covers the age boundary, immediate format checks, account isolation, repeat review and refusal to write.

Suppression review is read-only. Only the [documented registration procedure](account-recovery.md#reviewed-registration-after-deletion) can release an eligible hold. Include released markers in the private 14-day review. The recovery batch counts eligible reviews under `registrationReviews`. After 720 hours and explicit hold clearance, applying the batch removes the operator and case reference. The account, provider, digest and review time remain to separate fresh registrations from prior ownership and reject earlier challenges.

## Recovery claims

[Recovery maintenance](../apps/api/src/recovery-retention.ts) previews up to 100 unsuccessful claims per account by default, with a maximum of 500. The suspended outcome records a refused request. It does not suspend the identity. Claims expire after 720 hours, subject to explicit hold clearance. Apply skips locked rows and requires maintenance access. There is no runtime endpoint or scheduled purge.

[Migration 0036](../apps/api/migrations/0036_recovery_retention.sql) protects disabled identities and restricts claim removal to the selected account. [Migration 0041](../apps/api/migrations/0041_control_history.sql) lets the maintenance role clear only the proof method on disabled records after 720 hours. Preview and apply report separate bounded counts for claims and proof methods. The [account recovery test](../apps/api/test/recovery.test.ts) verifies that disabled wallet and GitHub sign-ins stay blocked. Expiring the final suppression marker requires separate proof that reactivation and backup replay risks have ended.

## Workspace suspensions

Preview `retention controls <workspace-id>` and review all holds before adding `--apply --workspace-cleared`. [Control maintenance](../apps/api/src/control-retention.ts) removes complete suspension and clearance pairs after 720 hours when a later decision exists. It preserves the latest decision and skips locked pairs. Running writes, unknown outcomes and manual reviews block removal. Migration 0041 rejects partial removal even if an operator attempts to delete a clearance directly.

## Closed grant history

[Connection audit maintenance](../apps/api/src/agent-audit-retention.ts) previews one owner, agent and workspace. To apply, clear both the agent hold and the workspace hold. The same batch limits and lock handling as lifecycle maintenance apply.

Grant and revocation events must each be at least 720 hours old. The grant must also have expired or been revoked at least 720 hours ago. Outstanding work on the grant blocks deletion. The last resolution of every job and action on that grant must be at least 720 hours old, even for work started after the grant event.

[Disposable tests](../apps/api/test/platform-workflows.test.ts) verify that another workspace's evidence survives for the same agent. Current grants, revocation markers and the underlying connection records remain in place. No scheduled cleanup runs.

## Qualification setup steps

The [maintenance batch](../apps/api/src/qualification-retention.ts) targets one workspace and previews by default. Apply only after clearing holds. It removes duplicate wallet, challenge and provisioning steps when the registered agent exists, the request and latest run completed, the step and completion are at least 336 hours old and no run is active. Approval and observation data have separate reconciliation needs. The [fixture](../apps/api/test/qualification-retention.test.ts) verifies row limits, locking, age, workspace scope, repeat runs and preservation of the agent record.

## Dispatch history

[Dispatch maintenance](../apps/api/src/dispatch-retention.ts) previews one workspace or the global scope. Only an explicitly cleared hold allows deletion. Each batch counts complete stop and reviewed resume pairs, up to 500 pairs. Both records must be at least 720 hours old with a newer decision in that scope. A running action, uncertain outcome or pending review freezes cleanup in its scope and globally. The latest decision remains authoritative under the suppression policy. The maintenance role needs delete privileges. Runtime roles keep read access only.

The [PostgreSQL fixture](../apps/api/test/platform-workflows.test.ts) exercises workspace separation, global stops, the latest resume, locked pairs, batch limits, manual review and repeated cleanup.

## Standalone decisions

[Decision maintenance](../apps/api/src/decision-retention.ts) previews one owner's agent in one workspace. Apply requires clearance of both holds. The decision and the grant's expiry or revocation must be at least 720 hours old. Unexpired tokens and usable handoff codes protect replay state. Decisions attached to jobs or actions stay with their evidence. The batch skips locked grants and decisions, leaves usage counters unchanged and keeps the grant itself.

The [platform fixture](../apps/api/test/platform.test.ts) checks a second workspace, an active grant for the same agent, aged approvals and denials, fresh evidence, action and job references, concurrent locks, repeat runs and refusal of a revoked credential.

## GitHub receipts

[Receipt maintenance](../apps/api/src/receipt-retention.ts) previews one owner's agent in one workspace. Apply requires clearance of both holds. Count from the later of receipt creation and the last verified transition. At 336 hours, remove issue titles and repository descriptions while retaining the ID and URL. At 720 hours, remove the receipt. The receipt endpoint then returns 404. Proposal state, idempotency keys and usage counters stay intact.

The [database test](../apps/api/test/platform-workflows.test.ts) covers the owner endpoint, locked actions, recent verification, unresolved outcomes, batch size, scope and repeated runs. Only verified actions with no lease qualify. No hosted cleanup ran.

## Terminal GitHub actions

Run [usage cleanup](#execution-charges) and [receipt cleanup](#github-receipts) before [action maintenance](../apps/api/src/action-retention.ts). Scope the preview to one owner, agent and workspace. Apply only after clearing both holds. The grant must have expired or been revoked at least 720 hours ago. Any unexpired token or usable code protects the proposal against replay.

The batch skips locked grants and actions, leases, missing terminal transitions, unresolved outcomes and operations with charges, receipts or outstanding reviews. The proposal, transitions and attempts must all be at least 720 hours old. Attempts and transitions are deleted before the proposal in the same transaction. Run [decision maintenance](#standalone-decisions) afterwards. The [database fixture](../apps/api/test/platform-workflows.test.ts) checks dependency order, isolation and repeat runs. Open grants retain their replay records.

## Manual reviews

[Migration 0038](../apps/api/migrations/0038_review_retention.sql) allows a manually reviewed operation to enter charge cleanup only after a confirmed or not-found decision and at least 720 hours since the last review. The observation does not create a provider receipt. Unknown outcomes and inconclusive reviews alone remain protected.

Run usage cleanup before action cleanup. Both holds must be cleared for the action. The grant, evidence and lease checks above still apply. Inconclusive notes are removed before the closing decision. A deferred database check rolls back deletion if the parent action survives, preventing a closed case from reappearing in the review queue. [Tests](../apps/api/test/platform-workflows.test.ts) cover the 719 and 720 hour boundary, unresolved cases and rollback.

## Terminal research jobs

Run [usage cleanup](#execution-charges) and [research cleanup](#research-result-maintenance) before [job maintenance](../apps/api/src/job-retention.ts). Preview one owner's agent in one workspace. Clear both holds before applying. The [closed grant checks](../apps/api/src/retention-grant.ts) are shared with action and decision maintenance. Creation and completion must both be at least 720 hours old. Only succeeded, failed and cancelled jobs with no lease, results, evidence or charges qualify. Locked jobs and grants are skipped.

The [database fixture](../apps/api/test/platform-workflows.test.ts) verifies a replay while the grant is active, refusal after revocation and cleanup, preservation of pending work and separate expiry of research evidence. Decisions remain for [decision maintenance](#standalone-decisions).

## Grants and events

Run `connections` to expire eligible audit history before running `grants`. The [grant batch](../apps/api/src/retention-grant.ts) waits for the event to close or expire and for at least 720 hours since grant expiry or revocation. While an event is open, the unique grant row prevents a second connection. Even after closure, remaining tokens, codes, decisions, jobs, actions and audit entries protect the grant. Review retained dependencies before retrying.

Run `events` last. A workspace event must be closed or expired for 336 hours and have no grants or handoff sessions left. A [PostgreSQL test](../apps/api/test/platform-workflows.test.ts) covers an open and a locked event, revocation history, an expired token, a remaining session, a second workspace, repeat runs and the 335 and 336 hour boundary.

## Superseded check results

Use the workspace `checks` command for [older qualification runs](../apps/api/src/check-history-retention.ts). It clears the prior signed result after 720 hours when a newer completed run is current and no checks are active. If the prior run has a delivery, it must have been delivered at least 720 hours ago and its payload must have expired. An unresolved delivery protects its run.

Each observation remains until a strictly newer completed run has the same check name. This preserves partial refreshes and ties. The [database fixture](../apps/api/test/qualification-retention.test.ts) covers delayed replacement, current results, delivery failures, another workspace, locked requests and reruns. Run IDs and idempotency records remain intact.

## Final qualification reports

Run `final-reports` after delivery, approval and consent cleanup. [Maintenance](../apps/api/src/qualification-retention.ts) requires a completed request and latest run. The request deadline, setup expiry, all terminal runs and all delivered acknowledgements must be at least 720 hours old. Pending or undated work, unexpired delivery content, consent records including withdrawals, and approval records prevent cleanup.

Each batch counts runs. It clears the signed report and replaces check outcomes with `unavailable`, method `retention_expired` and the UTC run completion time. These markers prevent older successes from resurfacing and keep expired checks distinct from pending work. The latest run also clears duplicate participant checks. Request metadata, agent registration, run IDs and replay keys remain. Repeat until the preview is empty and recheck skipped locks.

The [fixture](../apps/api/test/qualification-retention.test.ts) reads the resulting request through the application and validates the markers against the shared schema. A forced failure on the final write rolls back both marker creation and participant cleanup.

### Signed report replay rehearsal

On 23 December 2026 a disposable schema running the compiled API rejected premature cleanup. After simulated aging, each of the following commands processed one record in order and zero on repeat.

1. `deliveries` removed the acknowledged webhook content.
2. `webhook-targets` cleared its destination from the original request.
3. `approval-setup` removed the duplicate setup copy.
4. `approval-history` retired the settled observation.
5. `consents` expired the unrevoked proof.
6. `final-reports` cleared the signed result and replaced observations.

The [API regression test](../apps/api/test/api.test.ts) covers a request without separate publication approvals. A test operator signs consent and the worker produces a signed report. A simulated receiver acknowledges delivery once. After cleanup the original input returns the same request, a changed destination returns HTTP 409, and a second delivery pass sends nothing. The request detail returns no signature and reports the expired runtime check as unavailable.

## Request content

After [migration 0040](../apps/api/migrations/0040_request_content.sql), preview `retention request-content <workspace-id>`. Apply only after checking holds, with `--apply --workspace-cleared`. Upgrade every reader before applying cleanup. Older versions assume every request has a payload.

The [job](../apps/api/src/qualification-retention.ts) removes the submitted payload, including roster, reference, destination and repository. It waits 336 hours after the latest deadline, setup expiry or run completion. Provisioning, unresolved runs, pending delivery content, signed results, consent and approvals prevent removal. For completed requests run the delivery, consent, approval and final report jobs first. Report outstanding holds beyond the target window.

[Migration 0042](../apps/api/migrations/0042_request_keys.sql) changes request creation to retain a workspace-scoped digest of the idempotency key. The migration backfills the digest while preserving existing keys for hold review. The next cleared `request-content` batch removes eligible original keys, including those on requests whose input was already removed. New requests discard the original key on insertion. Treat digests as sensitive and keep personal information out of keys.

Stop request writers before upgrading. The backfill locks the table and replaces the unique constraint. Resume only with a writer that looks up and inserts against the new digest. An older reader passing a compatibility drill does not establish write compatibility. Restoring an earlier writer requires a verified matching database restore.

The request ID, workspace, key digest and input digest remain. Once the payload expires, lists omit the request and detail reads return 404. An identical submission with the original key returns 410. Changed input still returns 409. Neither retry provisions an agent or sends another webhook. Withdrawal by request ID remains available.

### Refresh keys

Deploy all request writers together. New refreshes store a digest scoped to the request. The updated writer recognizes both existing raw keys and new digests while the request is available. Older writers cannot recognize the new format.

After `request-content`, preview `retention refresh-keys <workspace-id>`. Once holds are cleared add `--apply --workspace-cleared`. Repeat until empty, checking for skipped locks. Each batch replaces refresh keys with run IDs prefixed by `expired:`. The job requires an expired parent payload, a terminal run completed at least 336 hours ago and no remaining signed result. Initial runs retain their marker. The request can no longer be refreshed.

### Recovery copy inventory

The [retired environment](retired-environment.md#removal-on-30-december-2026) was removed on 30 December 2026. Its earlier inventory below documents historical storage. Resource deletion does not verify erasure of independent copies.

**Neon internal recovery.** On 30 December 2026 the owner accepted [Neon’s documented retention](https://neon.com/docs/postgres/backup-restore/backups) for staging and the production candidate. Neon retains prior versions of storage files for 30 days for its own recovery. This supersedes the 29 December requirement for those versions only. It does not guarantee a per-row erasure date or provide 30 days of customer restore access. Customer history follows the configured branch window. Onleash-created snapshots, exports and their copies remain subject to the original seven-day deadline. No history setting changed.

For other providers obtain the scope, clock start, maximum lifetime, replica and archived version coverage, and treatment of copies made later. Compare those dates with the original capture deadline. Shortening the customer restore window alone cannot clear this check. Supabase describes [accessible backups](https://supabase.com/docs/guides/platform/backups) and [project deletion](https://supabase.com/docs/guides/platform/delete-project). Neither establishes an internal copy deadline after deleting a row from the active historical project.

On 1 January 2027 the [deadline check](local-operations.md#monitor-recurring-backups) returned a warning for both local stores. The only owner pair reaches 168 hours at 13:29:26.935 UTC and the first of four rehearsal pairs at 13:37:43.182 UTC that day. Neither store had expired, invalid, legacy, unexpected or unmatched entries at the check. The warning did not authorize deletion. Independent copies and preservation holds remain unverified.

Later on 1 January, the operator captured a new encrypted owner backup against the local owner PostgreSQL volume after stopping the application containers. The source matched all 42 migration checksums for that local revision. Both the initial scratch restore and a second verification from the stored pair matched the migration ledger and tracked entity counts. A follow-up inventory retained two owner pairs, one due within 24 hours. No older pair was deleted. The replacement covers the local owner database only.

On 30 December 2026 the [Supabase retention FAQ](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq) specified a 30-day period following project deletion and plan-dependent backup retention. The historical project was not deleted. Its internal retention after individual record removal remains unconfirmed. Both local deadline checks passed again with one owner pair and four rehearsal pairs. None were due within 24 hours.

On 29 December 2026 a filename-only review covered 725 local directories across Desktop, Documents, Downloads and one local OneDrive root. There were no matches for the standard archive or recovery key names, common numbered duplicates or explicitly named Onleash backup files. Four entries were skipped under link and offline exclusions. No file contents or cloud accounts were accessed. Renamed files, other devices, cloud history and unmapped destinations remain unverified. Use the [local deadline check](local-operations.md#local-backup-expiry) separately for the two managed stores.

On 28 December 2026 the owner could not confirm whether archives or recovery keys had been copied or synced off the device. The [local backup rehearsals](local-operations.md#monitor-recurring-backups) establish local restore coverage only. Confirm external destinations, expiry and historical provider timelines before publishing privacy terms under SEC-011.

On 27 December 2026, opening each store through Vercel confirmed distinct staging and candidate Neon projects. The main branch in each showed a six-hour history window, zero snapshots and no schedule. Neither observation establishes physical deletion timing or independent recovery. No settings changed.

On 27 December 2026 the owner and rehearsal inventories each reported one retained pair and no expired, legacy, invalid, unmatched or unexpected entries. These counts cover only the two local stores. The [backup writer tests](../scripts/backup-pair.test.mjs) simulate partial key and archive writes and collisions. A failed write triggers cleanup of files created by that attempt. A process crash or unsuccessful cleanup still requires inventory reconciliation.

Neon's [history window](https://neon.com/docs/introduction/branching) governs point-in-time recovery. The [deleted project recovery period](https://neon.com/faqs/create-new-neon-project) covers a different event. Neither proves that all physical copies of a deleted record expire within seven days. The [published DPA](https://neon.com/pdf/DPA.pdf#page=6) refers to separate deletion practices for archived copies. Verify any independent exports before publishing privacy terms.

On 25 December 2026 the production candidate had its own Neon project and one non-expiring branch. Its Backup & Restore panel showed a six-hour history window, no snapshots and no schedule. The candidate and staging project IDs differed. Neither branch history establishes independent disaster recovery.

On 25 December 2026 a read-only, network-disabled inspection of the unattached local volume found a PostgreSQL 17 data directory. A filename scan found no files ending in `.dump`, `.sql`, `.backup`, `.enc` or `.key`. Its records and origin remain unverified. No database server started against it. Preserve it until reviewed.

On 25 December 2026, the Vercel-managed Neon console showed one branch in the staging project. Its Backup & Restore panel reported a six-hour history window, no snapshots and no snapshot schedule. The branch itself has no expiry. The history window is within the seven-day limit for recovery copies. It does not establish when the provider removes underlying data or whether independent exports exist. No settings changed and no restore was run.

To check current retention, open the production candidate database through Vercel's **Open in Neon** action. Confirm the project and organization before reviewing **Branches** and each branch's **Postgres database → Backup & Restore** panel. Record the history window, snapshot count, expiry dates and schedule. An empty list of projects in a separately authorized account gives no evidence about the Vercel-managed project.

On 24 December 2026, local metadata showed six archive pairs, an empty prior restore directory and four project PostgreSQL volumes. Two volumes belonged to the running owner and rehearsal projects. One unused milestone volume reported zero bytes. A separate unattached volume reported 85.2 MB. Its purpose and contents are unverified. Preserve it pending owner review. Volume creation dates do not establish the age of database records or prove a backup exists.

On 25 December 2026, the historical Supabase project dashboard reported no backups. Under **Database → Backups**, the Scheduled backups panel confirmed that the current Free plan excludes project backups. The Point in time panel offered recovery only as a paid add-on. The earlier CLI result showed WAL-G enabled, point-in-time recovery disabled and a null backup list. Do not count that WAL-G flag as an available recovery copy.

Neither dashboard establishes when providers remove internal copies. No hosted backup was downloaded or changed. Confirm provider deletion timelines separately. Off-device copies of archives and recovery keys remain unconfirmed.

### Legacy capture review

On 25 December 2026 the owner authorized development data resets. The 16 December capture at ledger 0010 exceeded 168 hours. Its authenticated counts showed no actions, attempts, receipts, transitions, jobs or outbox entries. The UTC dump header agreed with the original file timestamp within two seconds. The ledger matched the owner database through version 10. A newer ledger 0010 archive and a fresh ledger 0016 backup each passed scratch restoration. The operator removed only the overdue archive and its individual key after rechecking the pair. This was a manual retirement of development data. No external hold register or off-device copy was verified.

At 13:30 UTC the owner inventory retained one fresh pair and five legacy pairs from 18 December. Those five reach 168 hours between 15:09 and 16:04 UTC on 25 December. Review each original capture before retirement. No invalid pairs or missing counterparts were detected.

At 16:30 UTC on 25 December 2026 a read-only inventory confirmed `onleash-owner` held one retained pair and five legacy pairs (zero invalid, missing or unexpected entries) and `onleash-rehearsal` held one retained pair (zero legacy, invalid, missing or unexpected entries). All five 18 December legacy pairs are now past 168 hours and await explicit owner review before retirement. No files were deleted.

At 17:06 UTC on 25 December 2026, after explicit owner approval, the fresh ledger 0016 owner backup passed a scratch restore matching ledger checksums and entity counts. All five overdue 18 December legacy pairs (ledgers 0010, 0012, 0013, 0014 and 0015, aged 169.05–169.96 hours by UTC dump header with matching entity counts) were retired individually by removing each recovery key before its encrypted archive. Follow-up inventories confirmed `onleash-owner` held one retained pair and `onleash-rehearsal` held one retained pair, with zero legacy, expired, invalid, missing or unexpected entries. Off-device copies and hosted provider deletion timelines remain unverified.

On 24 December 2026, the operator inventory authenticated six local archive pairs. A read-only review of the PostgreSQL dump headers found one capture on 16 December at ledger 0010 and five on 18 December at ledgers 0010, 0012, 0013, 0014 and 0015. Each recorded ledger matched the ordered migration checksums. The five later captures align with the workspace upgrades in the [tracker](TRACKER.md). The first capture exceeded 168 hours at review time.

The review streamed each authenticated dump in memory to PostgreSQL 17 `pg_restore --list` in a network-disabled, read-only container using UTC. It retained only the header date and matching ledger version. No dump was restored or written to disk. The date reflects the capture host clock. The old envelope lacks a bound archive identifier, so these dates do not authorize automatic deletion. Check the original records, holds and independent recovery coverage before manual retirement. All six pairs were intact at the end of the 24 December review.

## Local archive expiry

The [project isolation checks](../apps/api/test/backup-expiry.test.ts) exercise both directions of a project mismatch. A disposable rehearsal archive passed restoration under rehearsal and failed verification after moving the pair into the temporary owner folders. The owner drill also passed. See [local backup expiry](local-operations.md#local-backup-expiry) for the two storage locations.

On 25 December 2026 the [legacy restore rehearsal](local-operations.md#legacy-restore-verification) used a newly created, disposable pair in the earlier format. Verification rejected a timestamp one minute earlier than the dump header. The correct time restored the original ledger and row counts. The current-format drill also passed. No owner pair was restored or removed.

Inventory, verification and expiry share one payload check. Each authenticated record needs a nonempty snapshot and a canonical base64 archive with a PostgreSQL custom dump signature and following data. Invalid pairs require investigation. Only a scratch restore checks the dump against the recorded ledger and counts.

On 24 December 2026 the compiled maintenance commands at def76fa cleared synthetic request input, a retired key and an aged recovery proof in disposable PostgreSQL. A custom-format dump restored into a second scratch database passed all 41 ledger checks. The disabled method remained blocked, the old key was still reserved and the expired request rejected content restoration. This tests a logical restore on one host. The local inventory counted six legacy pairs without authenticated ages, zero invalid entries and no missing counterparts. No real archives or keys were deleted.

The [backup command](local-operations.md#local-backup-expiry) enforces the seven-day window for new local archives. On 22 December 2026, the ledger 0037 rehearsal passed capture, scratch restore, stored verification and preview with a temporary home directory. The [expiry fixture](../apps/api/test/backup-expiry.test.ts) exercised 167 and 168 hours, future and missing timestamps, altered data, shared keys, renamed pairs, preview and explicit deletion. No owner backups were expired. Scheduling, independent copies, legacy age review and hosted expiry remain open.

On 23 December 2026 the isolated ledger 0038 rehearsal inventoried one fresh pair, restored it with matching ledger and entity counts, and confirmed the expiry preview retained it. The [inventory fixture](../apps/api/test/backup-expiry.test.ts) also distinguishes legacy pairs, missing counterparts, failed validation and unexpected entries without emitting identifiers. The inventory covers only the two local directories.
