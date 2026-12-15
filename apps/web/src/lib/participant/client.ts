import type { ZodType, ZodTypeDef } from 'zod';

import {
  apiErrorSchema,
  challengeResponseSchema,
  checkResponseSchema,
  participantViewSchema,
  setupTokenPattern,
  type ApiResult,
  type ChallengeResponse,
  type CheckResponse,
  type ParticipantView,
} from './schema';

/**
 * Server-side client for the participant routes of the onleash API. The browser never calls the API
 * directly: the API has no CORS, and setup links are capabilities that must stay out of third-party
 * requests and referrers. Import this only from server components and server actions.
 */

function apiBase(): string {
  return process.env.LEASH_API_URL ?? 'http://127.0.0.1:3002';
}

const notFound = {
  ok: false,
  status: 404,
  code: 'not_found',
  message: 'Setup link not found or expired',
} as const;

export async function participantCall<T>(
  token: string,
  suffix: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  body?: unknown,
): Promise<ApiResult<T>> {
  if (!setupTokenPattern.test(token)) return notFound;
  // Typed so `cache` (added to RequestInit by Next.js) also compiles under plain Node types in tests.
  const init: RequestInit & { cache: 'no-store' } = {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? null : JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    // The API bounds each provider call to 15 seconds.
    signal: AbortSignal.timeout(20_000),
  };
  let response: Response;
  try {
    response = await fetch(`${apiBase()}/participant/${token}${suffix}`, init);
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'api_unreachable',
      message: 'The onleash API could not be reached',
    };
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(json);
    return parsed.success
      ? { ok: false, status: response.status, ...parsed.data.error }
      : {
          ok: false,
          status: response.status,
          code: 'http_error',
          message: `Request failed (${response.status})`,
        };
  }
  const parsed = schema.safeParse(json);
  return parsed.success
    ? { ok: true, data: parsed.data }
    : {
        ok: false,
        status: 502,
        code: 'unexpected_response',
        message: 'The onleash API returned an unexpected response',
      };
}

export function getParticipant(token: string): Promise<ApiResult<ParticipantView>> {
  return participantCall(token, '', participantViewSchema);
}

export function postConsent(
  token: string,
  body: { statement: string; signature: string; operator: string },
): Promise<ApiResult<CheckResponse>> {
  return participantCall(token, '/consent', checkResponseSchema, body);
}

export function postGithubInstalled(
  token: string,
  body: { installation_id: number; state: string },
): Promise<ApiResult<CheckResponse>> {
  return participantCall(token, '/github-installed', checkResponseSchema, body);
}

export function postWalletChallenge(
  token: string,
  body: { address: string; role: 'agent_wallet' },
): Promise<ApiResult<ChallengeResponse>> {
  return participantCall(token, '/wallet-challenge', challengeResponseSchema, body);
}

export function postWalletVerify(
  token: string,
  body: { challenge_id: string; signature: string },
): Promise<ApiResult<CheckResponse>> {
  return participantCall(token, '/wallet-verify', checkResponseSchema, body);
}

export function agentChallenge(token: string) {
  return participantCall(token, '/agent-challenge', challengeResponseSchema, {});
}
export function agentVerify(token: string, id: string, signature: string) {
  return participantCall(token, '/agent-verify', checkResponseSchema, {
    challenge_id: id,
    signature,
  });
}
