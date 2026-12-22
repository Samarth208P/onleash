# Help and recovery

Use [the help page](https://onleash-pearl.vercel.app/help) without signing in. Features in the current owner build may be unavailable on an older hosted API.

## Contact

For general questions or a suspension review, [open a public issue](https://github.com/Samarth208P/onleash/issues/new). Include the affected screen, expected behavior and a sanitized error message. Omit names, account identifiers, customer content, tokens, setup links and keys. There is no guaranteed response time.

For unexpected access, exposed credentials or a write after revocation, stop new work, preserve evidence privately and [contact the security responder](../SECURITY.md). Keep details private if the form is unavailable. Both GitHub routes require a GitHub account.

| Problem | First action | Contact |
| --- | --- | --- |
| Lost sign-in or exposed device | Use a different enrolled method, [disable the lost method](account-recovery.md) and end other sessions. Support cannot replace proof of ownership. | Private security report for suspected compromise |
| Expired invitation or participant link | Request a fresh link through your existing channel. Check the organization and scope before signing. | Inviting organizer |
| Unwanted connection | Pause the agent, revoke access and review outstanding approvals. Work already sent can finish. | Workspace owner, then private security report for unexpected effects |
| GitHub action has no clear outcome | Check Activity and provider records. Leave unresolved work for review. Repeating a write can duplicate it. | Workspace owner |
| Integration rejects a request | Check the [callback and event](organization-quickstart.md), credential rotation and [API contract](api-contract.md). Verify signatures before accepting deliveries. | Public issue with synthetic reproduction |
| Export or deletion | [Download the profile](account-recovery.md#export-and-delete-an-account) before closure. Transfer or archive any workspace with no other owner. | Workspace owner for handoff, public issue for general questions |

## Preview limits

The [owner preview policy](../apps/api/src/plan.ts) allows three owned workspaces. Each workspace allows five members, five connected agents, one installation and 20 outstanding proposals. A paused grant still occupies a seat. Daily limits reset at 00:00 UTC. Each comment counts toward both the 10 comments and 50 executions allowed per day.

When capacity is limited, new work can pause. Check usage in Workspaces. Wait for the reset before retrying a quota refusal. For uncertain outcomes, reconcile the existing operation first. See [capacity planning](capacity.md) for hosting constraints.
