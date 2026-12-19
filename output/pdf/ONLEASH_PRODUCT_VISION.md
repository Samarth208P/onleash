# onleash | Product vision

**Sam and Djay · Review draft 01 · 15 December 2026**

Proposed scope only. Implementation awaits founder review.

## One place to manage your agents

An owner should be able to see what each assistant can do, approve a specific action and check the result. Start with agents people already use.

### Who it serves

An everyday owner signs in with GitHub and pairs a compatible assistant. No wallet, model account or developer console is required to explore the guided demo. Developers get a separate area for integrating their apps.

### The first useful task

Scout spots outdated instructions in a repository. It proposes a comment on issue #42. The owner sees the exact text, approves once and opens the published comment from the activity record.

### Why someone would return

One inbox gathers requests across connected apps. An owner can compare outcomes, reduce a permission or pause an agent without searching through separate developer dashboards.

### The boundary of control

onleash governs actions that pass through participating integrations. An assistant may have independent access elsewhere. Show that distinction when pairing and when revoking access.

## From pairing to proof

A newcomer should complete the first supported connection in under three minutes and the first approved workflow in under five.

### Explore before signing in

Use an isolated workspace with clearly labeled sample data. Let visitors approve, reject and revoke a simulated request. The demo cannot contact an external account.

### Connect an existing assistant

Start with guided Model Context Protocol (MCP) pairing. Show the app name, resource, allowed operations, expiry and call limit. A paired installation and an independently verified signing key get different labels.

### Review the exact effect

Scout wants to post one comment on acme/docs issue #42. “The setup guide references Node 18. This package requires Node 22.” Show the requesting app and a five-minute expiry. Offer Reject and Approve once. Editing the text creates a fresh request.

### Find the result

Home highlights pending decisions. Agents holds profiles and access controls. Approvals shows requests. Activity links receipts and outcomes. Settings holds security and recovery. Keep developer tools and optional wallets in secondary navigation.

### Design for everyday use

Use plain language, responsive layouts, light and dark themes, keyboard support and reduced motion. Target WCAG 2.2 AA. Explain empty, offline, unknown and expired states without relying on color.

## Decisions for Sam and Djay

Use this page to record agreement, changes and owners before scheduling implementation. All responsibilities below are proposals.

### Product and first users

Can five owners bring an existing assistant and test the GitHub comment journey? Which compatible client should the team validate first? Choose a second receiving app and a developer who can test it independently.

### Proposed division of work

Sam leads identity, policy, data migration and deployment. Djay leads onboarding, the design system, user sessions and integration examples. Both review permission language, action receipts and launch evidence. Adjust for availability and strengths.

### Schedule and sustainability

Budget 54-85 engineering days for the core beta with one experienced engineer. Testnet brings the total to 62-99 days. These are effort estimates. Decide who monitors usage, runs restores and handles support when capacity is reached.

### Scope and sign-off

Confirm GitHub first, MCP before A2A, no hosted model and no financial authority in the beta. Decide whether future team management or higher usage could fund ongoing operations. Record objections and unresolved risks before approving Phase 0.


## References

- [Research report](https://github.com/Samarth208P/onleash/blob/main/docs/agent-management-report.md)
- [Repository map](https://github.com/Samarth208P/onleash/blob/main/docs/architecture/README.md)
