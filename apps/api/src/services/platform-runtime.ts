import { agentEndpoint } from '@leash/agent';
import type { CheckOutcome, CreateRequest } from '@leash/shared';
import { performRuntimeCheck, readAgentCard, type RuntimeConfig } from './runtime.js';

export interface ResearchJobContext {
  id: string;
  agent_id: string;
  runtime_id?: string;
  organization_id: string;
  repo: string;
  endpoint: string;
  public_key: string;
  expires_at: Date;
}
export interface PlatformRuntime {
  provision(id: string, signal: AbortSignal): Promise<{ endpoint: string; public_key: string }>;
  execute(job: ResearchJobContext, signal: AbortSignal): Promise<CheckOutcome>;
}
const input = (repo: string, deadline: Date): CreateRequest => ({
  reference: 'platform-research',
  action: 'provision',
  checks: ['operator_consent', 'sample_task'],
  resource_scope: { repo, permissions: ['contents:read'] },
  deadline: deadline.toISOString(),
  template: 'github-research-v1',
  test_id: 'repo-summary-v1',
});

/** Managed endpoints only. A user-supplied agent URL never receives the runtime credential. */
export function createPlatformRuntime(config: RuntimeConfig): PlatformRuntime | undefined {
  const origin = config.LEASH_RUNTIME_URL,
    secret = config.LEASH_RUNTIME_SECRET;
  if (!origin || !secret) return undefined;
  return {
    async provision(id, signal) {
      const endpoint = agentEndpoint(origin, id);
      const card = await readAgentCard(endpoint, signal);
      const proof = await performRuntimeCheck(
        endpoint,
        secret,
        card.leash_signing_key,
        {
          requestId: id,
          organizationId: id,
          operationId: `register:${id}`,
          signal,
          input: input('Samarth208P/Leash', new Date(Date.now() + 60000)),
        },
        'agent_control',
      );
      if (proof.result !== 'verified') throw new Error('Runtime key control unavailable');
      return { endpoint, public_key: card.leash_signing_key };
    },
    async execute(job, signal) {
      const slot = job.runtime_id ?? job.agent_id;
      if (job.endpoint !== agentEndpoint(origin, slot))
        throw new Error('Managed endpoint mismatch');
      return performRuntimeCheck(
        job.endpoint,
        secret,
        job.public_key,
        {
          requestId: slot,
          organizationId: job.organization_id,
          operationId: job.id,
          input: input(job.repo, job.expires_at),
          signal,
        },
        'sample_task',
      );
    },
  };
}

export function platformWorkflowOptions(
  config: RuntimeConfig & {
    GITHUB_APP_ID?: string | undefined;
    githubPrivateKey?: string | undefined;
    LEASH_GITHUB_STATE_SECRET?: string | undefined;
  },
) {
  return {
    runtime: createPlatformRuntime(config),
    qualification: {
      github: !!(
        config.GITHUB_APP_ID &&
        config.githubPrivateKey &&
        config.LEASH_GITHUB_STATE_SECRET
      ),
      runtime: !!(config.LEASH_RUNTIME_URL && config.LEASH_RUNTIME_SECRET),
      chain_reads: !!config.LEASH_SEPOLIA_RPC_URL,
    },
  };
}
