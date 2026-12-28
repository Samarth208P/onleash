import { requireChainBinding } from './chain-privacy.js';
import {
  accountPolicyDigest,
  identityPublication,
  ONLEASH_SEPOLIA,
  onleashIdentityConfig,
  RECEIPT_SELECTOR,
  type AccountPolicy,
  type ApprovalPurpose,
} from '@leash/identity';
import {
  addressSchema,
  distinctAddresses,
  agentRecordSchema,
  type AgentRecord,
  type CheckOutcome,
} from '@leash/shared';
import type { Address } from 'viem';
import { ApiError } from '../errors.js';
import type { Database, RequestRow } from '../database.js';

export interface ChainPlanConfig {
  PUBLIC_API_URL: string;
  LEASH_ENS_ISSUER_ADDRESS?: string | undefined;
  LEASH_ENS_WRITER_ADDRESS?: string | undefined;
  LEASH_RECEIPT_ADDRESS?: string | undefined;
  LEASH_RECEIPT_ORGANIZER?: string | undefined;
}
type PlanRequest = Pick<RequestRow, 'id' | 'organization_id' | 'input' | 'deadline'>;
const invalid = (message: string) => new ApiError(409, 'approval_unavailable', message);
function address(value: string): Address {
  if (!addressSchema.safeParse(value).success) throw invalid('Invalid plan address');
  return value as Address;
}

/** Derive intent from the immutable request, the server's agent record, and current operator evidence. */
export async function loadChainPlan(
  sql: Database,
  row: PlanRequest,
  config: ChainPlanConfig,
  purpose: ApprovalPurpose,
) {
  const requested = purpose === 'publication' ? 'ens_binding' : 'account_policy';
  if (!row.input.checks.includes(requested)) throw invalid('Approval was not requested');
  const [consent] = await sql<{ outcome: CheckOutcome }[]>`SELECT outcome FROM participant_checks
    WHERE request_id=${row.id} AND name='operator_consent' AND outcome->>'result'='verified'
      AND COALESCE(outcome->'detail'->>'mock','false') <> 'true'
      AND (outcome->>'expires_at' IS NULL OR (outcome->>'expires_at')::timestamptz>clock_timestamp())`;
  const signers = new Set(
    consent?.outcome.evidence
      ?.filter((e) => e.kind === 'operator' || e.kind === 'operator_address')
      .map((e) => e.ref.toLowerCase()),
  );
  if (signers.size !== 1) throw invalid('Verify operator consent before requesting approval');
  const operator = address([...signers][0]!);
  const [saved] = await sql<
    { record: AgentRecord }[]
  >`SELECT record FROM agents WHERE request_id=${row.id}`;
  const parsed = agentRecordSchema.safeParse(saved?.record ?? row.input.existing_agent);
  if (!parsed.success || !parsed.data.endpoint)
    throw invalid('A request-bound agent endpoint is required');
  const agent = parsed.data;
  const binding = await requireChainBinding(sql, row.id, row.organization_id);
  const base = {
    audience: new URL(config.PUBLIC_API_URL).origin,
    organizationId: row.organization_id,
    requestId: row.id,
    operator,
  };
  const g = agent.governed_account;
  if (g && g.operator.toLowerCase() !== operator)
    throw invalid('Account operator differs from the consent signer');
  const configured = [
    config.LEASH_ENS_ISSUER_ADDRESS,
    config.LEASH_ENS_WRITER_ADDRESS,
    config.LEASH_RECEIPT_ADDRESS,
    config.LEASH_RECEIPT_ORGANIZER,
  ].filter((value) => value !== undefined);
  if (
    !distinctAddresses([
      ONLEASH_SEPOLIA.owner,
      operator,
      ...configured,
      ...(g ? [g.address, g.executor, g.broadcaster, g.recovery] : []),
    ])
  )
    throw invalid('Chain authorities and contract addresses must be valid and separate');
  if (purpose === 'publication') {
    const expiry = BigInt(Math.floor(row.deadline.getTime() / 1000));
    if (!config.LEASH_ENS_ISSUER_ADDRESS || !config.LEASH_ENS_WRITER_ADDRESS)
      throw new ApiError(
        503,
        'publication_not_configured',
        'Dedicated ENS issuer and record writer are required',
      );
    const issuer = address(config.LEASH_ENS_ISSUER_ADDRESS),
      recordWriter = address(config.LEASH_ENS_WRITER_ADDRESS);
    if (expiry > BigInt(Math.floor(Date.now() / 1000)) + 366n * 86400n)
      throw invalid('Name expiry must be within one year');
    const identityConfig = onleashIdentityConfig(
      ONLEASH_SEPOLIA.identityRegistry,
      expiry < ONLEASH_SEPOLIA.parentExpiry ? expiry : ONLEASH_SEPOLIA.parentExpiry,
      { operator, issuer, recordWriter },
      binding.identityId,
    );
    const publication = identityPublication(row.id, agent, identityConfig, binding.opening);
    return {
      purpose,
      agent,
      identityConfig,
      binding,
      publication,
      scope: { ...base, purpose, intentDigest: publication.approvalDigest },
      preview: {
        chain_id: ONLEASH_SEPOLIA.chainId,
        metadata: publication.metadata,
        registry: identityConfig.registry,
        parent_registry: identityConfig.parentRegistry,
        resolver: identityConfig.resolver,
        operator,
        issuer: identityConfig.issuer,
        record_writer: identityConfig.recordWriter,
        expiry: identityConfig.nameExpiry.toString(),
      },
    };
  }
  if (!config.LEASH_RECEIPT_ADDRESS)
    throw new ApiError(
      503,
      'policy_not_configured',
      'The Sepolia receipt contract is not configured',
    );
  if (!g) throw invalid('The request does not have a proposed governed account');
  const policy: AccountPolicy = {
    operator,
    executor: address(g.executor),
    broadcaster: address(g.broadcaster),
    recovery: address(g.recovery),
    receipt: address(config.LEASH_RECEIPT_ADDRESS),
  };
  let intentDigest;
  try {
    intentDigest = accountPolicyDigest(binding.accountId, policy);
  } catch {
    throw invalid('The proposed account policy contains invalid or overlapping roles');
  }
  return {
    purpose,
    agent,
    policy,
    binding,
    scope: { ...base, purpose, intentDigest },
    preview: {
      chain_id: ONLEASH_SEPOLIA.chainId,
      proposed_account: g.address,
      receipt_format:
        'Randomized result commitment. Account roles, timing and permission expiry remain public.',
      permission_expiry: row.deadline.toISOString(),
      address_verification: 'must match factory prediction before execution',
      ...policy,
      selector: RECEIPT_SELECTOR,
      function: 'submitReceipt(bytes32,bytes32)',
      signing_actions: [3],
      broadcasting_actions: [6],
      time_lock_seconds: 86400,
    },
  };
}
