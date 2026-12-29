# Team-owned agents and consent proposal

**FUT-002 ? Pending independent review.** Personal agents retain their existing owner. No team role confers authority to act for an agent. This proposal enables no new permission.

## Ownership and enrollment

Create a new agent in exactly one active workspace, with a separate key and principal. Do not convert personal agents or import their grants, receipts, tokens, memories or pending requests. An owner proposes the purpose, permitted repository, allowed read operations, quotas, expiry and named approvers. Each named approver accepts personally after recent authentication. Show the exact responsibilities and a decline option. Until an owner and a distinct administrator have accepted the same version, the agent stays inactive. A single-person team continues to use personal agents.

## Who can do what

| Actor | Allowed | Excluded |
| --- | --- | --- |
| Workspace owner | Propose enrollment, replace the roster, pause or retire | Self-approve a proposal or inherit consent on transfer |
| Enrolled administrator | Review scope, approve an eligible request, decline or withdraw | Name another approver or expand scope |
| Members and integration keys | Request actions through an active scoped grant | Enroll, approve, export keys or change the roster |
| Enrolled people | Pause immediately, revoke their own consent and inspect their decisions | Approve after removal or on behalf of another person |

## Decision lifecycle

1. Present the workspace, agent, destination, operation, exact effect, remaining calls and expiry. A request references immutable versions of the enrollment, policy, key and grant. Never reuse an enrollment decision as permission to publish content.
2. Allow only the reads listed in the active mandate. For a future write, require two distinct enrolled people, including the owner, to confirm the same immutable effect after recent sign-in. Exclude the requester from both votes. If the requester is unknown or there are too few eligible people, deny. A single decline closes the request. Payments, transfers, key export and autonomous spending remain excluded.
3. Recheck eligibility when accepting a vote, claiming a job and immediately before dispatch. Serialize changes against the workspace and enrollment version. Duplicate votes count once. Expiry, loss of membership, transfer, key rotation, scope changes or withdrawal invalidate previous votes and outstanding credentials. Re-enrollment requires fresh consent from everyone.
4. Cancel unsent work on pause or withdrawal. For an effect already sent, reconcile against the provider before permitting further writes. Never replay a write because the roster changed. A signed receipt records the result and applicable consent version. Receipt possession grants no permissions.

## Review before implementation

The product owner and an independent reviewer must decide whether two-person approval is workable for small teams, whether a managed key can meet team custody requirements and what decision details each participant may inspect. Record their dated decisions and unresolved concerns privately. Keep named votes out of analytics and notifications. Apply the [retention policy](retention.md) to consent history and preserve only the replay barriers needed after expiry.

Acceptance requires demonstrating cross-workspace rejection, concurrent vote and removal, decline after an initial approval, duplicate votes, expired sessions, an owner transfer during dispatch and recovery after a lost provider response. No review or demonstration is recorded yet.
