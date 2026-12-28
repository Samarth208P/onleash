import {
  createIdentityClient,
  readAccountPolicy,
  verifyIdentity,
  verifyOnleashDiscovery,
  verifyOnleashParent,
} from '@leash/identity';
import type { Address } from 'viem';
import { unavailable, type Adapters } from '../adapters.js';
import type { Database } from '../database.js';
import { ApiError } from '../errors.js';
import { loadChainPlan, type ChainPlanConfig } from './chain-plan.js';
import { readChainBinding } from './chain-privacy.js';
import { approvedForObservation } from './approvals.js';

export type ChainAdapterConfig = Omit<ChainPlanConfig, 'PUBLIC_API_URL'> & {
  PUBLIC_API_URL?: string | undefined;
  LEASH_SEPOLIA_RPC_URL?: string | undefined;
};
/** All operations here are observations. Refresh must never call a signer or alter an account. */
export function createChainCheck(config: ChainAdapterConfig, sql?: Database): Adapters['check'] {
  if (!config.LEASH_SEPOLIA_RPC_URL) return undefined;
  const client = createIdentityClient(config.LEASH_SEPOLIA_RPC_URL);
  return async (context) => {
    const { signal, name, agent } = context;
    signal.throwIfAborted();
    if (name !== 'ens_resolution' && name !== 'ens_binding' && name !== 'account_policy')
      return unavailable('check_adapter_not_configured');
    if (!agent) return unavailable('agent_unavailable');
    if (name === 'ens_resolution') {
      const binding =
        sql && agent.ens?.startsWith('proof-')
          ? await readChainBinding(sql, context.requestId, context.organizationId)
          : undefined;
      const result = await verifyOnleashDiscovery(
        client,
        agent,
        binding && { requestId: context.requestId, opening: binding.opening },
      );
      signal.throwIfAborted();
      return result;
    }
    if (!sql || !config.PUBLIC_API_URL) return unavailable('approval_store_not_configured');
    try {
      const plan = await loadChainPlan(
        sql,
        {
          id: context.requestId,
          organization_id: context.organizationId,
          deadline: new Date(context.input.deadline),
          input: context.input,
        },
        { ...config, PUBLIC_API_URL: config.PUBLIC_API_URL },
        name === 'ens_binding' ? 'publication' : 'account_policy',
      );
      if (!(await approvedForObservation(sql, plan.scope)))
        return unavailable('signed_approval_required');
      signal.throwIfAborted();
      if (plan.purpose === 'publication' && agent.ens !== plan.publication.name) {
        return {
          result: 'failed',
          method: 'approved_publication',
          observed_at: new Date().toISOString(),
          detail: { reason: 'approved_name_mismatch' },
        };
      }
      if (plan.purpose === 'publication') {
        const parent = await verifyOnleashParent(client);
        if (parent.result !== 'verified') return parent;
      }
      const result =
        plan.purpose === 'publication'
          ? (
              await verifyIdentity({
                client,
                agent,
                config: plan.identityConfig,
                expectedUri: plan.publication.uri,
                commitment: plan.publication.metadata.commitment,
              })
            ).ens_binding
          : await readAccountPolicy(
              client,
              plan.agent.governed_account!.address as Address,
              plan.policy,
              plan.binding.accountId,
            );
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (error instanceof ApiError) return unavailable(error.code);
      throw error;
    }
  };
}
