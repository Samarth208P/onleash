import { z } from 'zod';
import {
  checkNameSchema,
  checkOutcomeSchema,
  dateTimeSchema,
  requestStates,
  type CheckName,
} from '@onleash/shared';

/**
 * Parsers for the participant routes of the onleash API (apps/api/src/app.ts, docs/api-contract.md).
 * They validate what the web server receives; they do not define the contract. The response shape
 * of GET /participant/{setupToken} is not in @onleash/shared yet; moving it there is proposed in the
 * participant-flow handoff so the API and the web app share one schema.
 */
export const setupTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export const participantViewSchema = z.object({
  request_id: z.string().uuid(),
  reference: z.string(),
  state: z.enum(requestStates),
  action: z.enum(['provision', 'connect_existing']),
  checks: z.array(checkNameSchema),
  resource_scope: z.object({ repo: z.string(), permissions: z.array(z.string()) }),
  deadline: dateTimeSchema,
  consent_statement: z.string(),
  revocation_statement: z.string().max(4096).optional(),
  remaining: z.array(checkNameSchema),
});
export type ParticipantView = z.infer<typeof participantViewSchema>;

export const checkResponseSchema = z.object({ check: checkOutcomeSchema });
export type CheckResponse = z.infer<typeof checkResponseSchema>;

export const challengeResponseSchema = z.object({
  challenge_id: z.string().uuid(),
  message: z.string(),
  expires_at: dateTimeSchema,
});
export type ChallengeResponse = z.infer<typeof challengeResponseSchema>;

export const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; status: number; code: string; message: string };

/** Checks the participant completes in the setup flow, in the order the page shows them. */
export const participantSteps = [
  'operator_consent',
  'github_access',
  'agent_wallet_control',
  'agent_control',
] as const satisfies readonly CheckName[];
export type ParticipantStep = (typeof participantSteps)[number];
