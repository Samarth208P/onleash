# Forecast monthly capacity

Run `node scripts/forecast.mjs docs/capacity.example.json` to check the [synthetic example](capacity.example.json). The projected worker usage is 3,000 of 4,000 seconds (75%). All sample allowances are fictional. The command reads one file locally and makes no service changes.

For an operational review, copy the example outside the repository. Use only aggregate readings from [local operations](local-operations.md) and the relevant provider dashboards. Keep identifiers, log lines and credentials out of the file.

- Use a single billing period of 28–31 days and set `days` to the number of completed days since it began. For different reset dates, calculate each resource against its own period and reconcile missing entries manually.
- Enter each approved allowance in the indicated unit. For counters, use cumulative consumption since the period began. The projection scales it by the ratio of period length to elapsed days.
- For database and backup storage, enter the opening size as `start` and today's size as `observed`. Only positive net growth is extrapolated. Check scheduled retention changes and unusual peaks separately.
- Leave an unknown resource out or use null. Missing readings and projections at or above 100% exit with status 1. Invalid data also fails. A partial maximum is a lower bound. Never use it to relax limits.
- Review projected units over allowance against current supplier pricing and any spending approval. The report makes no assumptions about tariffs and cannot enable paid usage. Daily workspace quotas and provider rate windows still apply independently.

## Apply the [capacity policy](DECISIONS.md)

Record the review time, period, limiting resource and rounded-up percentage. Set `ONLEASH_CAPACITY_PERCENT` on every API replica to the report's highest percentage and restart through the normal deployment process. This step is manual. Check the public `GET /v1/platform/capabilities` response after each change.

| Percentage | State | Effect |
| --- | --- | --- |
| Below 50 | normal | Standard admission |
| 50 to below 75 | review | Check the limiting resource and growth trend |
| 75 to below 90 | reduced | Pause new research jobs |
| 90 or more | limited | Also pause new accounts, organizations, agents and action proposals |

Existing work can drain. Existing sign-in, review, denial and revocation remain available. Clients can retrieve work with the original idempotency key. A malformed nonempty value selects limited mode. Blank means unmeasured and leaves admission open for local development. Before reducing restrictions, obtain a complete fresh reading and verify the resulting state. Repeat daily and after unexpected spikes.

## Proposed migration from owner preview

This is a design for SAAS-013. Prices, a provider, rollout dates and paid tiers are undecided. Preview continues without collecting payment details.

### Preserve existing access

At a future approved cutoff, record each existing workspace ID once against a versioned preview policy. Preserve that policy for these workspaces until an owner explicitly opts into another plan. Renaming a workspace, rotating a key, accepting an invitation or transferring ownership keeps the same assignment. Newly created workspaces use the published default at creation. A new workspace cannot inherit another workspace's exception by reusing its name.

The [current server policy](../apps/api/src/plan.ts) allows three owned workspaces per account. Keep that account limit independent of workspace changes. Each preview workspace gets five members, five connected agents, one installation and twenty outstanding proposals. Fifty daily executions include at most ten comments. Reset both counters at 00:00 UTC. Keep paused seats, shared execution counts and per-connection limits consistent with the current rules. A higher allowance never changes a permission, approval requirement, provider budget, suspension or service capacity restriction.

### Change a plan safely

1. Show the owner the existing and proposed limits, effective time and any overages. Require fresh owner authentication and explicit acceptance. Record the workspace, actor, previous and new policy versions, reason, effective time and a unique operation ID.
2. Serialize changes per workspace and check the expected previous version. Ignore duplicate operations and reject stale ones. Apply an upgrade only after confirmation. Schedule a reduction at the disclosed boundary. Reuse existing reservations and keep the original UTC day for retries.
3. If current usage exceeds a reduced limit, display the overage and block additions in that category until usage falls within bounds. Preserve sign-in, history, permitted exports, revocation and removal. Keep existing memberships intact. Recheck quotas at dispatch and reconcile any operation already sent.
4. During migration, compare proposed assignments and usage with the current server snapshot in read-only mode. Halt rollout on missing mappings or mismatched counts. Restore the prior assignment by recording a compensating change. Preserve accumulated usage and the audit trail.

Before enabling any change, rehearse duplicate and out-of-order events, transfer during an upgrade, a downgrade over each limit, midnight retries and rollback in isolated workspaces. Verify unchanged counters and unaffected neighbors. Provider reconciliation and cost approval remain separate work under FUT-007.
