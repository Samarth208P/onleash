# Independent review of workspace isolation

SEC-016 is open. No reviewer has been assigned. The release owner must record an independent decision before admitting sensitive workloads.

## Review scope

Record the exact commit, migration ledger, review date, reviewer and any areas they implemented. Assign those areas to another reviewer. Review the [trust boundaries](architecture/threat-model.md), [route permissions](route-permissions.md) and [workspace isolation matrix](tenant-isolation.md) against the code at that commit. Use a disposable local environment and synthetic fixtures. Keep sensitive findings in the [private reporting channel](../SECURITY.md).

| Boundary | Evidence to inspect | Expected result |
| --- | --- | --- |
| API entry points | Compare registered routes with the permission matrix. Check the public exceptions and the principal, resource and refusal for each protected operation. | A missing credential cannot authorize work. A report without valid evidence cannot establish current status. |
| Shared administrator | Follow the same person's delegated sessions in two workspaces through removal from one. Inspect persisted connection state after each attempted change. | The removed session loses read and write access and cannot be renewed. The other session can revoke only its own workspace's connection. |
| Personal and workspace authority | Compare owner and manager access to agent exports, approvals, receipts and account changes. Review profile export and deletion with the wrong account or stale proof. | Workspace authority cannot stand in for personal ownership or fresh proof. Exports omit credentials. |
| Queued work and evidence | Follow a grant through revocation, dispatch and recovery using the [worker procedures](worker-operations.md). Inspect usage and receipts alongside the action state. | Revocation blocks new work. Uncertain publications require reconciliation. An ambiguous match stays in review without another write. |
| Database roles | Compare API, worker and migration permissions with [staging grants](../scripts/staging-grants.sql). Review tenant constraints and protected history. | Runtime roles cannot edit the ledger or rewrite protected evidence. Cross-workspace references are rejected. |

## Reproduce the local baseline

Use a clean checkout, frozen dependencies and built packages. Set `TEST_DATABASE_URL` to disposable loopback PostgreSQL 17 with permission to create roles and schemas. Never use a forwarded port or shared database. Run from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build:packages
pnpm exec vitest run apps/api/test/route-permissions.test.ts apps/api/test/tenant-isolation.test.ts apps/api/test/privileges.test.ts apps/api/test/workspace-policy.test.ts apps/api/test/redaction.test.ts apps/api/test/accounts.test.ts
```

On 29 December 2026 at `14b7840`, all 19 tests in these six files passed with no skips. The inventory contained 114 operations, including five public exceptions. Of the other 109 probes, 108 expected refusals and one expected a negative signature status. Inspect the results for skipped database checks before relying on a rerun. The baseline covers selected controls. The reviewer must also evaluate the surrounding implementation, queued-work cases and omissions independently. Effective hosted grants require separate staging evidence under SEC-003.

## Record the decision

Keep the detailed report private. For each boundary record the reviewer, revision, evidence examined, uncovered areas and outcome. For each finding record impact, owner, corrective commit, retest evidence and outstanding risk. Record any scope exclusions explicitly.

Add a sanitized entry to [SEC-016](TRACKER.md) with the date, reviewer, revision, reviewed scope, disposition and any restrictions. Leave the gate open if any boundary lacks independent coverage or the reviewer has withheld clearance. Reassess changes to reviewed boundaries before release.
