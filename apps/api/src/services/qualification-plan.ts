import { addressSchema } from '@leash/shared';
/** This sequence is CLI-only. Each existing command retains its approval and journal boundary. */
export const qualificationSteps = ['account', 'policy', 'publish', 'authorize', 'receipt'] as const;
export type QualificationStep = (typeof qualificationSteps)[number];
export interface QualificationPlanResult {
  request_id: string;
  status: 'chain_steps_completed' | 'action_required';
  completed_steps: QualificationStep[];
  transactions: { step: QualificationStep; hash: string }[];
  failed_step?: QualificationStep;
  reason?: 'operation_failed' | 'readback_not_verified';
  next_action: string;
}
type ChainCommand = (argv: string[]) => Promise<unknown>;
const hash = /^0x[0-9a-fA-F]{64}$/;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function verified(step: QualificationStep, result: unknown) {
  if (step === 'authorize') return typeof result === 'string' && hash.test(result);
  if (!record(result)) return false;
  if (step === 'policy' || step === 'receipt') return result.result === 'verified';
  if (step === 'account')
    return (
      result.chain_id === 11155111 &&
      typeof result.address === 'string' &&
      addressSchema.safeParse(result.address).success
    );
  const registry = result.registry;
  return (
    typeof result.name === 'string' &&
    /^proof-[0-9a-f]{32}\.onleash\.eth$/.test(result.name) &&
    result.name === result.approved_name &&
    record(registry) &&
    registry.chain_id === 11155111 &&
    registry.standard === 'ERC-8004' &&
    typeof registry.address === 'string' &&
    addressSchema.safeParse(registry.address).success &&
    typeof registry.agent_id === 'string' &&
    /^[0-9]+$/.test(registry.agent_id)
  );
}

function transactionHashes(result: unknown): string[] {
  if (typeof result === 'string' && hash.test(result)) return [result];
  if (!record(result) || !Array.isArray(result.evidence)) return [];
  return [
    ...new Set(
      result.evidence.flatMap((entry: unknown) =>
        record(entry) &&
        entry.kind === 'transaction' &&
        typeof entry.ref === 'string' &&
        hash.test(entry.ref)
          ? [entry.ref]
          : [],
      ),
    ),
  ];
}

const recovery: Record<QualificationStep, string> = {
  account:
    'Verify the current ENS parent route, account-policy approval, operator wallet, fee cap and journal.',
  policy: 'Review the account-policy approval, operator/broadcaster wallets, fee cap and journal.',
  publish: 'Review the publication approval, issuer/writer permissions, wallet access and journal.',
  authorize:
    'Review the account-policy approval, receipt organizer wallet, request deadline and journal.',
  receipt:
    'Refresh stale research and review the account-policy approval, executor authority, fee cap and journal.',
};

/**
 * No signer or provider is created here. The injected command performs each exact approved
 * operation, including readback, and rechecks authorization before every signature/broadcast.
 * Completed steps are reconciled by the existing durable journal when the whole plan is retried.
 */
export async function runQualificationPlan(
  argv: readonly string[],
  run: ChainCommand,
): Promise<QualificationPlanResult> {
  const requestId = argv[1];
  if (
    argv.length !== 3 ||
    argv[0] !== 'complete' ||
    argv[2] !== '--broadcast' ||
    !requestId ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId)
  )
    throw new Error('Usage: chain complete <canonical-request-uuid> --broadcast');
  const completed_steps: QualificationStep[] = [];
  const transactions: QualificationPlanResult['transactions'] = [];
  for (const step of qualificationSteps) {
    let reason: QualificationPlanResult['reason'];
    try {
      const result = await run([step, requestId, '--broadcast']);
      if (!verified(step, result)) reason = 'readback_not_verified';
      else {
        completed_steps.push(step);
        transactions.push(...transactionHashes(result).map((hash) => ({ step, hash })));
      }
    } catch {
      // Never include provider/SQL errors, signer payloads or arbitrary command output.
      reason = 'operation_failed';
    }
    if (reason)
      return {
        request_id: requestId,
        status: 'action_required',
        completed_steps,
        transactions,
        failed_step: step,
        reason,
        next_action: `${recovery[step]} Renew expired approvals for the same intent, then rerun this command with the same request and configuration. Already mined operations are not rolled back.`,
      };
  }
  return {
    request_id: requestId,
    status: 'chain_steps_completed',
    completed_steps,
    transactions,
    next_action:
      'Refresh the requested qualification checks in the dashboard and verify signed delivery and admission in the receiving portal. Separately record the approved public Bloxchain rejection test. This command does not establish qualified admission or complete sponsor evidence.',
  };
}
