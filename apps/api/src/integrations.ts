import type { CheckOutcome } from '@onleash/shared';
import type { Adapters } from './adapters.js';
import { unavailable } from './adapters.js';
import { createChainCheck, type ChainAdapterConfig } from './services/chain-check.js';
import { createRuntimeAdapters, type RuntimeConfig } from './services/runtime.js';
import { verifyAgentEndpoint } from './endpoint-proof.js';
import { checkRoster, recheckConsent, recordConsent } from '@onleash/operator';
import {
  accessMethod,
  checkGithubAccess,
  createGithubAppApi,
  verifyInstallState,
  type GithubAppApi,
} from '@onleash/github';
import { consentStatement } from './app.js';
import { sqlParticipantStore, type ParticipantStore } from './participant-store.js';
import type { Database } from './database.js';

export interface AdapterConfig extends ChainAdapterConfig, RuntimeConfig {
  GITHUB_APP_ID?: string | undefined;
  githubPrivateKey?: string | undefined;
  LEASH_GITHUB_STATE_SECRET?: string | undefined;
}

const failed = (reason: string, method: string): CheckOutcome => ({
  result: 'failed',
  method,
  observed_at: new Date().toISOString(),
  detail: { reason },
});

/** Integration entry point owned jointly with djay.
 * ENS discovery is read-only. Missing services stay unavailable; never install test doubles.
 * Resource provisioning may compose identity/account helpers only after separately persisted approvals.
 * Check refreshes are read-only and must not call registration/configuration helpers.
 * Consent needs the database; GitHub needs the database, App credentials and the state secret. */
export function createAdapters(
  config: AdapterConfig,
  deps: { sql?: Database; store?: ParticipantStore; github?: GithubAppApi } = {},
): Adapters {
  const chain = createChainCheck(config, deps.sql);
  const store = deps.store ?? (deps.sql ? sqlParticipantStore(deps.sql) : undefined);
  const stateSecret = config.LEASH_GITHUB_STATE_SECRET;
  const github =
    store && stateSecret
      ? (deps.github ??
        (config.GITHUB_APP_ID && config.githubPrivateKey
          ? createGithubAppApi({ appId: config.GITHUB_APP_ID, privateKey: config.githubPrivateKey })
          : undefined))
      : undefined;
  if (!chain && !store) return {};
  const runtime = createRuntimeAdapters(config, deps.sql, github);
  const adapters: Adapters = {
    ...(runtime.provisionAgent ? { provisionAgent: runtime.provisionAgent } : {}),
    ...(deps.sql ? { verifyAgentEndpoint } : {}),
    check: async (context) => {
      const { name, requestId, signal } = context;
      signal.throwIfAborted();
      if (runtime.check && ['sample_task', 'runtime', 'agent_control'].includes(name))
        return runtime.check(context);
      if (chain && ['ens_resolution', 'ens_binding', 'account_policy'].includes(name))
        return chain(context);
      if (name === 'operator_consent' && store) {
        const row = await store.getRequest(requestId);
        if (!row) return unavailable('request_unavailable');
        return recheckConsent(await store.consent.get(requestId), consentStatement(row));
      }
      if (name === 'github_access' && store && github) {
        const installation = await store.getInstallation(requestId);
        if (!installation) return failed('installation_missing', accessMethod);
        return checkGithubAccess(github, installation, { signal });
      }
      if (name === 'team_membership') {
        if (!store || !context.input.roster) return unavailable('roster_not_configured');
        const row = await store.getRequest(requestId);
        const consent = await store.consent.get(requestId);
        if (
          !row ||
          !consent ||
          row.organization_id !== context.organizationId ||
          consent.organizationId !== context.organizationId ||
          (await recheckConsent(consent, consentStatement(row))).result !== 'verified'
        )
          return unavailable('current_operator_consent_required');
        return {
          ...checkRoster(context.input.roster.members, consent.operator),
          expires_at: consent.expiresAt.toISOString(),
        };
      }
      return unavailable('check_adapter_not_configured');
    },
  };
  if (store)
    adapters.verifyConsent = async ({
      requestId,
      organizationId,
      input,
      statement,
      signature,
      operator,
    }) =>
      recordConsent({
        requestId,
        organizationId,
        statement,
        signature,
        operator,
        deadline: new Date(input.deadline),
        store: store.consent,
      });
  if (store && github && stateSecret)
    adapters.githubInstalled = async ({ requestId, input, installationId, state, signal }) => {
      const verified = verifyInstallState(state, 'verified', stateSecret);
      if (!verified) return failed('state_invalid', accessMethod);
      if (verified.requestId !== requestId) return failed('state_request_mismatch', accessMethod);
      if (verified.installationId !== installationId)
        return failed('state_installation_mismatch', accessMethod);
      if (!(await store.consumeNonce(verified.nonce, requestId)))
        return failed('state_replayed', accessMethod);
      const repo = input.resource_scope.repo;
      const outcome = await checkGithubAccess(github, { installationId, repo }, { signal });
      if (outcome.result !== 'verified') return outcome;
      const detail = outcome.detail as {
        permissions: Record<string, string>;
        repository_selection: 'all' | 'selected';
      };
      await store.saveInstallation({
        requestId,
        installationId,
        githubUserId: verified.githubUserId,
        githubLogin: verified.githubLogin,
        repo,
        permissions: detail.permissions,
        repositorySelection: detail.repository_selection,
        verifiedAt: new Date(outcome.observed_at),
      });
      return {
        ...outcome,
        evidence: [
          ...(outcome.evidence ?? []),
          { kind: 'github_installer', ref: verified.githubLogin },
        ],
      };
    };
  return adapters;
}
