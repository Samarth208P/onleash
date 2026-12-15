import type { AgentRecord, CheckName, CheckOutcome, CreateRequest } from '@onleash/shared';

/** Adapters must honor abort, bound output, and reconcile resources by operationId before writes. */
export interface OperationContext {
  requestId: string;
  organizationId: string;
  operationId: string;
  input: CreateRequest;
  signal: AbortSignal;
}
export interface Adapters {
  provisionAgent?: (context: OperationContext) => Promise<AgentRecord>;
  verifyConsent?: (
    context: OperationContext & { statement: string; signature: string; operator: string },
  ) => Promise<CheckOutcome>;
  githubInstalled?: (
    context: OperationContext & { installationId: number; state: string },
  ) => Promise<CheckOutcome>;
  check?: (
    context: OperationContext & { name: CheckName; agent: AgentRecord | null },
  ) => Promise<CheckOutcome>;
  /** Must verify the endpoint itself serves this request's challenge, via protected egress. */
  verifyAgentEndpoint?: (
    context: OperationContext & { endpoint: string; challengeId: string; signature: string },
  ) => Promise<boolean>;
}
export function unavailable(reason: string): CheckOutcome {
  return {
    result: 'unavailable',
    method: 'dependency',
    observed_at: new Date().toISOString(),
    detail: { reason },
  };
}
export async function bounded<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 15_000,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Operation timed out'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
