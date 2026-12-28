import { EthereumValidator } from 'validator0x/ethereum';
import { z } from 'zod';

export const checkNames = [
  'operator_consent',
  'team_membership',
  'proof_of_personhood',
  'github_access',
  'agent_control',
  'agent_wallet_control',
  'ens_binding',
  'ens_resolution',
  'account_policy',
  'runtime',
  'sample_task',
] as const;
export const checkNameSchema = z.enum(checkNames);
export type CheckName = z.infer<typeof checkNameSchema>;
export const dateTimeSchema = z.string().datetime({ offset: true });
const ethereum = new EthereumValidator();
export const addressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .refine(
    (value) => ethereum.validate(value, { allowBurnAddress: false }).valid,
    'Invalid Ethereum address or checksum',
  );
/** Validate checksums before comparing addresses case-insensitively. */
export function distinctAddresses(values: readonly (string | undefined)[]): boolean {
  const seen = new Set<string>();
  for (const value of values) {
    if (!value || !addressSchema.safeParse(value).success || seen.has(value.toLowerCase()))
      return false;
    seen.add(value.toLowerCase());
  }
  return true;
}
export const httpsUrlSchema = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  }, 'Expected an HTTPS URL without credentials or fragment');
export const checkOutcomeSchema = z
  .object({
    result: z.enum([
      'verified',
      'failed',
      'unavailable',
      'not_requested',
      'pending',
      'reachable',
      'unreachable',
      'passed',
    ]),
    method: z.string().min(1).max(100).optional(),
    observed_at: dateTimeSchema,
    expires_at: dateTimeSchema.optional(),
    evidence: z
      .array(z.object({ kind: z.string().max(100), ref: z.string().max(2048) }).strict())
      .max(32)
      .optional(),
    detail: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type CheckOutcome = z.infer<typeof checkOutcomeSchema>;
export const walletRoleSchema = z.enum(['agent_wallet', 'operator_wallet', 'payment_address']);
export const agentRecordSchema = z
  .object({
    id: z.string().min(1).max(200),
    mode: z.enum(['provisioned', 'connected']),
    endpoint: httpsUrlSchema.optional(),
    signing_key: z.string().max(4096).optional(),
    ens: z.string().max(255).optional(),
    registry: z
      .object({
        chain_id: z.number().int().positive(),
        standard: z.literal('ERC-8004'),
        address: addressSchema,
        agent_id: z.string().regex(/^\d+$/),
      })
      .strict()
      .optional(),
    wallets: z
      .array(
        z
          .object({
            role: walletRoleSchema,
            chain_id: z.number().int().positive(),
            address: addressSchema,
          })
          .strict(),
      )
      .max(8),
    governed_account: z
      .object({
        chain_id: z.literal(11155111),
        address: addressSchema,
        operator: addressSchema,
        executor: addressSchema,
        broadcaster: addressSchema,
        recovery: addressSchema,
      })
      .strict()
      .optional(),
  })
  .strict();
export type AgentRecord = z.infer<typeof agentRecordSchema>;

const uniqueChecks = z
  .array(checkNameSchema)
  .min(1)
  .max(checkNames.length)
  .refine((values) => new Set(values).size === values.length, 'Duplicate checks');
export const createRequestSchema = z
  .object({
    reference: z.string().trim().min(1).max(200),
    action: z.enum(['provision', 'connect_existing']),
    checks: uniqueChecks
      .refine((values) => values.includes('operator_consent'), 'operator_consent is required')
      .refine(
        (values) => !values.includes('proof_of_personhood'),
        'Proof of personhood is not supported in the pilot',
      ),
    resource_scope: z
      .object({
        repo: z.string().regex(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/),
        permissions: z.tuple([z.literal('contents:read')]),
      })
      .strict(),
    deadline: dateTimeSchema,
    webhook_url: httpsUrlSchema.optional(),
    template: z.literal('github-research-v1').default('github-research-v1'),
    test_id: z.literal('repo-summary-v1').default('repo-summary-v1'),
    existing_agent: agentRecordSchema.optional(),
    roster: z
      .object({
        members: z
          .array(addressSchema.transform((address) => address.toLowerCase()))
          .min(1)
          .max(500)
          .refine(
            (members) => new Set(members).size === members.length,
            'Duplicate roster addresses',
          )
          .transform((members) => members.sort()),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.checks.includes('team_membership') !== Boolean(value.roster))
      ctx.addIssue({
        code: 'custom',
        path: ['roster'],
        message: 'A roster is required exactly when team_membership is requested',
      });
    if (
      value.action === 'connect_existing' &&
      (!value.existing_agent?.endpoint ||
        !value.existing_agent.signing_key ||
        value.existing_agent.mode !== 'connected' ||
        !value.checks.includes('agent_control'))
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Connected agents require endpoint, signing_key, connected mode and agent_control',
      });
    }
    if (value.action === 'provision' && value.existing_agent)
      ctx.addIssue({
        code: 'custom',
        message: 'Provision requests cannot supply an existing agent',
      });
  });
export type CreateRequest = z.infer<typeof createRequestSchema>;
export const refreshSchema = z.object({ checks: uniqueChecks }).strict();
export const requestStates = [
  'participant_action_required',
  'provisioning',
  'completed',
  'action_required',
] as const;
export type RequestState = (typeof requestStates)[number];
export type CheckMap = Record<CheckName, CheckOutcome>;
export interface RequestView {
  request_id: string;
  organization_id: string;
  reference: string;
  state: RequestState;
  requested_checks: CheckName[];
  created_at: string;
  deadline: string;
  agent: AgentRecord | null;
  checks: CheckMap;
  latest_run_id: string | null;
  failed_steps: string[];
}
export interface ResultPayload extends RequestView {
  chain_opening?: string;
  version: '1';
  run_id: string;
  issued_at: string;
  expires_at: string;
}
/** Sign and verify the encoded payload, never reconstructed JSON. */
export interface SignedEnvelope {
  version: '1';
  algorithm: 'Ed25519';
  key_id: string;
  payload: string;
  signature: string;
}
export interface DeliveryPayload {
  version: '1';
  delivery_id: string;
  request_id: string;
  organization_id: string;
  created_at: string;
  result: SignedEnvelope;
}
export const resultPayloadSchema = z
  .object({
    chain_opening: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    version: z.literal('1'),
    request_id: z.string().uuid(),
    organization_id: z.string().uuid(),
    reference: z.string().max(200),
    state: z.enum(requestStates),
    requested_checks: uniqueChecks,
    created_at: dateTimeSchema,
    deadline: dateTimeSchema,
    agent: agentRecordSchema.nullable(),
    checks: z
      .object(
        Object.fromEntries(checkNames.map((name) => [name, checkOutcomeSchema])) as Record<
          CheckName,
          typeof checkOutcomeSchema
        >,
      )
      .strict(),
    latest_run_id: z.string().uuid().nullable(),
    run_id: z.string().uuid(),
    issued_at: dateTimeSchema,
    expires_at: dateTimeSchema,
    failed_steps: z.array(z.string().max(100)).max(12),
  })
  .strict();
export function isSuccessfulCheck(name: CheckName, outcome: CheckOutcome): boolean {
  return (
    outcome.result ===
    (name === 'runtime' ? 'reachable' : name === 'sample_task' ? 'passed' : 'verified')
  );
}

/** Only use the digest observed by the worker for this request's most recent qualification. */
export function qualifiedDigest(
  outcome: CheckOutcome | undefined,
  now = Date.now(),
): `0x${string}` {
  const evidence = outcome?.evidence?.filter((item) => item.kind === 'task_digest');
  const observed = Date.parse(outcome?.observed_at ?? '');
  if (
    outcome?.result !== 'passed' ||
    outcome.detail?.rubric !== 'repo-summary-v1' ||
    !Number.isFinite(observed) ||
    observed > now ||
    now - observed > 300000 ||
    !Number.isFinite(Date.parse(outcome.expires_at ?? '')) ||
    !outcome.expires_at ||
    Date.parse(outcome.expires_at) <= now ||
    evidence?.length !== 1 ||
    /^0x0{64}$/i.test(evidence[0]!.ref) ||
    !/^0x[0-9a-fA-F]{64}$/.test(evidence[0]!.ref)
  )
    throw Error('A fresh, passed repo-summary-v1 task and a single result digest are required');
  return evidence[0]!.ref as `0x${string}`;
}

export * from './platform.js';
export * from './metrics.js';
