'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  getParticipant,
  postConsent,
  postWalletChallenge,
  postWalletVerify,
} from '@/lib/participant/client';
import { githubInstallConfig, startInstall, startAuthorization } from '@/lib/participant/github';
import type { ApiResult, ChallengeResponse, CheckResponse } from '@/lib/participant/schema';

// Thin proxies so the browser reaches the API only through this server. Each call is scoped by the
// setup token, which the API validates; no extra authority is added here.

export async function submitConsent(
  token: string,
  statement: string,
  signature: string,
  operator: string,
): Promise<ApiResult<CheckResponse>> {
  return postConsent(token, { statement, signature, operator });
}

/** Sends the participant to GitHub. The request ID comes from the API, not the browser. */
export async function startGithubInstall(token: string): Promise<{ error: string }> {
  return beginGithub(token, false);
}

export async function authorizeExistingGithub(token: string): Promise<{ error: string }> {
  return beginGithub(token, true);
}

async function beginGithub(token: string, existing: boolean): Promise<{ error: string }> {
  const config = githubInstallConfig();
  if (!config) return { error: "The GitHub App isn't set up on this onleash server yet." };
  const view = await getParticipant(token);
  if (!view.ok) return { error: view.message };
  if (
    view.data.state !== 'participant_action_required' ||
    !view.data.checks.includes('github_access') ||
    view.data.remaining.includes('operator_consent')
  )
    return { error: 'Complete operator consent on the current request before connecting GitHub.' };
  const start = (existing ? startAuthorization : startInstall)(
    { token, requestId: view.data.request_id },
    config,
    process.env.NODE_ENV === 'production',
  );
  (await cookies()).set(start.cookie.name, start.cookie.value, {
    path: '/github/callback',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: start.cookie.maxAge,
  });
  redirect(start.url);
}

export async function requestWalletChallenge(
  token: string,
  address: string,
): Promise<ApiResult<ChallengeResponse>> {
  return postWalletChallenge(token, { address, role: 'agent_wallet' });
}

export async function submitWalletSignature(
  token: string,
  challengeId: string,
  signature: string,
): Promise<ApiResult<CheckResponse>> {
  return postWalletVerify(token, { challenge_id: challengeId, signature });
}

export async function getAgentChallenge(token: string) {
  return (await import('@/lib/participant/client')).agentChallenge(token);
}
export async function verifyAgent(token: string, id: string, signature: string) {
  return (await import('@/lib/participant/client')).agentVerify(token, id, signature);
}

export async function reloadRequest(token: string) {
  const r = await (await import('@/lib/participant/client')).getParticipant(token);
  return r.ok ? { ok: true as const } : r;
}

export async function withdrawConsent(token: string, statement: string, signature: string) {
  const { participantCall } = await import('@/lib/participant/client');
  const { z } = await import('zod');
  return participantCall(token, '/revoke', z.object({ revoked: z.literal(true) }), {
    statement: z.string().max(4096).parse(statement),
    signature: z
      .string()
      .regex(/^0x[0-9a-fA-F]{130}$/)
      .parse(signature),
  });
}
export async function withdrawalStatement(token: string) {
  const { participantCall } = await import('@/lib/participant/client');
  const { z } = await import('zod');
  return participantCall(
    token,
    '/revoke',
    z.object({ revocation_statement: z.string().max(4096) }),
  );
}
