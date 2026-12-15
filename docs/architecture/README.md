# Agent management foundation

The [assessment](../agent-management-report.md) describes the proposed product. The directories below reserve places for future work. They contain design notes only and introduce no routes, dependencies or database changes.

| Work area | Existing starting point | Reserved directory |
| --- | --- | --- |
| Owner experience | [Platform workspace](../../apps/web/src/app/platform/workspace.tsx) | [Agent profiles](../../apps/web/src/features/agents/) |
| Data contracts | [Platform types](../../packages/shared/src/platform.ts) | [Agent schemas](../../packages/shared/src/agents/) |
| Agent history and metrics | [Platform routes](../../apps/api/src/platform.ts) | [Agent services](../../apps/api/src/services/agents/) |
| Action review | [Workflow routes](../../apps/api/src/platform-workflows.ts) | [Action services](../../apps/api/src/services/actions/) |
| Receiving apps | [Sample portal](../../apps/sample-portal/) | [Integration examples](../../examples/integrations/) |

## First milestone

1. Trace one managed and one external agent through the [existing workflow](../connected-workflows.md). Record which observations each supports.
2. Define a shared profile response and metric definitions before adding an owner read endpoint. Keep the existing agent UUID.
3. Render one agent across two connections. Verify pagination, empty history and organization isolation using existing test suites.

Keep signing code in [identity](../../packages/identity/), runtime proofs in [agent](../../packages/agent/) and repository access in [github](../../packages/github/). Keep the existing [chain integration](../chain-integration.md) separate from everyday connections. Revisit extraction of a standalone SDK after a second application uses the same contracts.
