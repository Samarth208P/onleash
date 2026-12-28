import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  agentEndpoint,
  currentRevision,
  jobToken,
  readBounded,
  research,
  taskDigest,
  verifyProof,
  type Job,
} from '@leash/agent';
import { checkGithubAccess, type GithubAppApi } from '@leash/github';
import {
  assertAgentPublicKey,
  createIdentityClient,
  predictGovernedAccount,
} from '@leash/identity';
import { recheckConsent } from '@leash/operator';
import { addressSchema, type AgentRecord, type CheckOutcome } from '@leash/shared';
import { getAddress, zeroAddress } from 'viem';
import { unavailable, type Adapters, type OperationContext } from '../adapters.js';
import { consentStatement } from '../app.js';
import type { Database } from '../database.js';
import { requireChainBinding } from './chain-privacy.js';
import { sqlParticipantStore } from '../participant-store.js';

export interface RuntimeConfig {
  LEASH_RUNTIME_URL?: string | undefined;
  LEASH_RUNTIME_SECRET?: string | undefined;
  LEASH_SEPOLIA_RPC_URL?: string | undefined;
  LEASH_EXECUTOR_ADDRESS?: string | undefined;
  LEASH_BROADCASTER_ADDRESS?: string | undefined;
  LEASH_RECOVERY_ADDRESS?: string | undefined;
}

const cardSchema = z.object({
  protocolVersion: z.literal('0.3.0'),
  url: z.string(),
  leash_signing_key: z.string().max(256),
  leash_executor_address: addressSchema.optional(),
});
const rpcSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.string(),
  result: z.object({
    kind: z.literal('message'),
    role: z.literal('agent'),
    metadata: z
      .object({
        runtimeVersion: z
          .string()
          .regex(/^\d{1,4}\.\d{1,4}(?:\.\d{1,4})?$/)
          .optional(),
      })
      .optional(),
    parts: z.tuple([z.object({ kind: z.literal('data'), data: z.unknown() })]),
  }),
});

export async function readAgentCard(endpoint: string, signal: AbortSignal) {
  const raw = await readBounded(
    await fetch(endpoint + '/.well-known/agent-card.json', { signal, redirect: 'error' }),
    8192,
  );
  const card = cardSchema.parse(JSON.parse(raw));
  if (card.url !== endpoint) throw Error('Runtime endpoint mismatch');
  assertAgentPublicKey(card.leash_signing_key);
  return card;
}
export async function readAgentKey(endpoint: string, signal: AbortSignal) {
  return (await readAgentCard(endpoint, signal)).leash_signing_key;
}

export async function performRuntimeCheck(
  endpoint: string,
  secret: string,
  pem: string,
  context: OperationContext,
  name: 'agent_control' | 'runtime' | 'sample_task',
): Promise<CheckOutcome> {
  const start = Date.now(),
    nonce = randomUUID(),
    signal = AbortSignal.any([context.signal, AbortSignal.timeout(12000)]);
  const job: Job = {
    request_id: context.requestId,
    repo: context.input.resource_scope.repo,
    nonce,
    expires_at: Math.min(start + 30000, Date.parse(context.input.deadline)),
    operation: name === 'sample_task' ? 'repo-summary-v1' : 'probe',
    commit:
      name === 'sample_task'
        ? await currentRevision(context.input.resource_scope.repo, signal)
        : null,
  };
  // A failed liveness probe is an observation (`unreachable`), not a missing check. Anything
  // else that goes wrong stays `unavailable`; a cancelled operation still throws.
  const unreachable = (reason: string, extra: Record<string, unknown> = {}): CheckOutcome => ({
    result: 'unreachable',
    method: 'signed_runtime_challenge',
    observed_at: new Date().toISOString(),
    detail: { reason, latency_ms: Date.now() - start, ...extra },
  });
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + jobToken(job, secret),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: nonce,
        method: 'message/send',
        params: {
          message: {
            kind: 'message',
            role: 'user',
            messageId: nonce,
            parts: [{ kind: 'data', data: job }],
          },
        },
      }),
    });
  } catch (error) {
    if (name !== 'runtime' || context.signal.aborted) throw error;
    return unreachable(signal.aborted ? 'timeout' : 'connection_failed');
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (name === 'runtime') return unreachable('http_error', { http_status: response.status });
    if (name === 'sample_task' && response.status === 422)
      return {
        result: 'failed',
        method: 'repo_summary_readback',
        observed_at: new Date().toISOString(),
        detail: { rubric: 'repo-summary-v1', reason: 'insufficient_readme' },
      };
    return unavailable('runtime_job_unavailable');
  }
  let proof, runtimeVersion: string | undefined;
  try {
    const wire = rpcSchema.parse(JSON.parse(await readBounded(response, 8192)));
    if (wire.id !== nonce) throw Error('Response ID mismatch');
    runtimeVersion = wire.result.metadata?.runtimeVersion;
    proof = verifyProof(wire.result.parts[0].data, job, pem);
  } catch {
    return {
      result: 'failed',
      method: 'ed25519_runtime',
      observed_at: new Date().toISOString(),
      detail: { reason: 'invalid_agent_response' },
    };
  }
  const observed_at = new Date().toISOString(),
    expires_at = new Date(
      Math.min(Date.parse(context.input.deadline), Date.now() + 300000),
    ).toISOString();
  const evidence = [
    { kind: 'challenge_id', ref: nonce },
    { kind: 'agent_signature', ref: proof.signature },
  ];
  if (!proof.summary)
    return {
      result: name === 'runtime' ? 'reachable' : 'verified',
      method: 'signed_runtime_challenge',
      observed_at,
      expires_at,
      evidence,
      detail: { latency_ms: Date.now() - start },
    };
  const independent = await research(job.repo, proof.summary.commit, signal);
  // Version labels describe the comparison, outside the signed proof.
  const evaluation = {
    task: job.operation,
    evaluator: 'readback-v1',
    runtime: runtimeVersion ?? 'unknown',
  };
  if (JSON.stringify(independent) !== JSON.stringify(proof.summary))
    return {
      result: 'failed',
      method: 'repo_summary_readback',
      observed_at,
      detail: { evaluation, reason: 'summary_differs_from_source' },
    };
  return {
    result: 'passed',
    method: 'repo_summary_readback',
    observed_at,
    expires_at,
    evidence: [
      ...evidence,
      { kind: 'task_digest', ref: taskDigest(proof) },
      { kind: 'github_commit', ref: proof.summary.commit },
      { kind: 'readme_sha256', ref: proof.summary.readme_sha256 },
    ],
    detail: { rubric: 'repo-summary-v1', duration_ms: Date.now() - start, evaluation, proof },
  };
}

/** Admit only the configured runtime. Existing-agent URLs never receive a job credential. */
export function createRuntimeAdapters(
  config: RuntimeConfig,
  sql?: Database,
  github?: GithubAppApi,
): Adapters {
  const { LEASH_RUNTIME_URL: origin, LEASH_RUNTIME_SECRET: secret } = config;
  if (!sql || !origin || !secret) return {};
  const store = sqlParticipantStore(sql);
  async function operator(context: OperationContext) {
    const row = await store.getRequest(context.requestId),
      consent = await store.consent.get(context.requestId);
    if (
      !row ||
      !consent ||
      row.organization_id !== context.organizationId ||
      consent.organizationId !== row.organization_id ||
      row.input.resource_scope.repo !== context.input.resource_scope.repo ||
      (await recheckConsent(consent, consentStatement(row))).result !== 'verified'
    )
      throw Error('Current request-bound consent required');
    return consent.operator;
  }
  return {
    provisionAgent: async (context) => {
      const accountOwner = await operator(context);
      const endpoint = agentEndpoint(origin, context.requestId);
      const card = await readAgentCard(endpoint, context.signal);
      const signing_key = card.leash_signing_key;
      const record: AgentRecord = {
        id: context.requestId,
        mode: 'provisioned',
        endpoint,
        signing_key,
        wallets: [],
      };
      if (context.input.checks.includes('account_policy')) {
        const {
          LEASH_SEPOLIA_RPC_URL: rpc,
          LEASH_BROADCASTER_ADDRESS: br,
          LEASH_RECOVERY_ADDRESS: rec,
        } = config;
        const exe = card.leash_executor_address ?? config.LEASH_EXECUTOR_ADDRESS;
        if (!rpc || !exe || !br || !rec) throw Error('Governance role addresses required');
        const executor = getAddress(exe),
          broadcaster = getAddress(br),
          recovery = getAddress(rec),
          roles = [executor, broadcaster, recovery, getAddress(accountOwner)];
        if (roles.includes(zeroAddress) || new Set(roles).size !== 4)
          throw Error('Distinct governance roles required');
        record.governed_account = {
          chain_id: 11155111,
          address: await predictGovernedAccount(
            createIdentityClient(rpc),
            (await requireChainBinding(sql, context.requestId, context.organizationId)).accountId,
            accountOwner,
          ),
          operator: accountOwner,
          executor,
          broadcaster,
          recovery,
        };
      }
      return record;
    },
    check: async (context) => {
      const { agent, name } = context;
      if (name !== 'runtime' && name !== 'agent_control' && name !== 'sample_task')
        return unavailable('check_adapter_not_configured');
      const endpoint = agentEndpoint(origin, context.requestId);
      if (
        !agent ||
        agent.mode !== 'provisioned' ||
        agent.endpoint !== endpoint ||
        !agent.signing_key
      )
        return unavailable('managed_agent_required');
      await operator(context);
      if (name === 'sample_task') {
        const installation = await store.getInstallation(context.requestId);
        if (
          !context.input.checks.includes('github_access') ||
          !github ||
          !installation ||
          installation.repo !== context.input.resource_scope.repo
        )
          return unavailable('approved_github_repository_required');
        const access = await checkGithubAccess(github, installation, { signal: context.signal });
        if (access.result !== 'verified') return unavailable('github_access_unconfirmed');
        // GitHub calls can outlive consent. Recheck before sending a new job to the agent.
        await operator(context);
      }
      return performRuntimeCheck(endpoint, secret, agent.signing_key, context, name);
    },
  };
}
