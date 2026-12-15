import { isAddress, recoverMessageAddress, verifyMessage } from 'viem';
import type { CheckName, CheckOutcome } from '@onleash/shared';
import {
  participantSteps,
  setupTokenPattern,
  type ApiResult,
  type ChallengeResponse,
  type CheckResponse,
  type ParticipantView,
} from '../src/lib/participant/schema';

/**
 * In-memory participant API fixture for unit tests. It is not onleash and proves
 * nothing to an organizer. It follows docs/api-contract.md so the UI can be exercised without the
 * real API's PostgreSQL. Signatures are checked for real; the GitHub step is simulated. Every
 * outcome carries detail.mock = true.
 */

export const MOCK_SETUP_TOKEN = 'mock-setup-link-for-local-ui-development-01';
/**
 * Mock GitHub installation IDs: one grants the requested repository, one does not, and one
 * stands for GitHub not answering (an `unavailable` outcome, not a failed check).
 */
export const MOCK_INSTALLATION_GRANTED = 1;
export const MOCK_INSTALLATION_WITHOUT_REPO = 2;
export const MOCK_INSTALLATION_UNAVAILABLE = 3;

const MOCK_ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001';
const MOCK_REQUEST_ID = '00000000-0000-4000-8000-000000000002';

interface MockRequest {
  view: Omit<ParticipantView, 'remaining' | 'consent_statement'>;
  observations: Map<CheckName, CheckOutcome>;
  challenge: { id: string; address: string; message: string; expiresAt: number } | null;
}

function freshRequest(): MockRequest {
  return {
    view: {
      request_id: MOCK_REQUEST_ID,
      reference: 'hackathon-team-7 (mock)',
      state: 'participant_action_required',
      action: 'provision',
      checks: ['operator_consent', 'github_access', 'agent_wallet_control', 'runtime'],
      resource_scope: { repo: 'leash-demo/public-research-repo', permissions: ['contents:read'] },
      deadline: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    },
    observations: new Map(),
    challenge: null,
  };
}

// Kept on globalThis so the dev server's module reloads do not reset progress mid-flow.
const store = globalThis as typeof globalThis & { __leashMockParticipant?: MockRequest };
function request(): MockRequest {
  store.__leashMockParticipant ??= freshRequest();
  return store.__leashMockParticipant;
}

export function resetMock(): void {
  store.__leashMockParticipant = freshRequest();
}

function fail(status: number, code: string, message: string) {
  return { ok: false, status, code, message } as const;
}
const notFound = fail(404, 'not_found', 'Setup link not found or expired');
const locked = fail(409, 'request_locked', 'Participant actions are closed for this request');

function consentStatement(r: MockRequest): string {
  return [
    'onleash onboarding consent v1',
    `Organization: ${MOCK_ORGANIZATION_ID}`,
    `Request: ${r.view.request_id}`,
    'Scope digest (SHA-256): mock-digest-not-computed',
    `Action: ${r.view.action}`,
    `Repository: ${r.view.resource_scope.repo}`,
    `Checks: ${r.view.checks.join(', ')}`,
    `Deadline: ${r.view.deadline}`,
    'I authorize the stated read-only repository onboarding and sharing its check results with this organization.',
    'This statement does not approve public metadata publication or wallet transactions.',
  ].join('\n');
}

function required(r: MockRequest): CheckName[] {
  return participantSteps.filter(
    (name) =>
      r.view.checks.includes(name) && !(name === 'agent_control' && r.view.action === 'provision'),
  );
}

function isVerified(outcome: CheckOutcome | undefined): boolean {
  return (
    outcome?.result === 'verified' &&
    (!outcome.expires_at || Date.parse(outcome.expires_at) > Date.now())
  );
}

function remaining(r: MockRequest): CheckName[] {
  return required(r).filter((name) => !isVerified(r.observations.get(name)));
}

function record(r: MockRequest, name: CheckName, outcome: CheckOutcome): ApiResult<CheckResponse> {
  r.observations.set(name, outcome);
  // Mirrors the API: once every participant check is verified, processing starts and the link closes.
  if (remaining(r).length === 0) r.view.state = 'provisioning';
  return { ok: true, data: { check: outcome } };
}

function open(token: string): MockRequest | null {
  return setupTokenPattern.test(token) && token === MOCK_SETUP_TOKEN ? request() : null;
}

export async function getParticipant(token: string): Promise<ApiResult<ParticipantView>> {
  const r = open(token);
  if (!r) return notFound;
  return {
    ok: true,
    data: { ...r.view, consent_statement: consentStatement(r), remaining: remaining(r) },
  };
}

export async function postConsent(
  token: string,
  body: { statement: string; signature: string; operator: string },
): Promise<ApiResult<CheckResponse>> {
  const r = open(token);
  if (!r) return notFound;
  if (r.view.state !== 'participant_action_required') return locked;
  if (body.statement !== consentStatement(r))
    return fail(400, 'consent_mismatch', 'Sign the exact current request statement');
  let operator: string;
  try {
    operator = await recoverMessageAddress({
      message: body.statement,
      signature: body.signature as `0x${string}`,
    });
  } catch {
    return record(r, 'operator_consent', {
      result: 'failed',
      method: 'operator_signature',
      observed_at: new Date().toISOString(),
      detail: { mock: true, reason: 'unreadable_signature' },
    });
  }
  // Any signature recovers some address; only the declared operator's signature counts.
  if (operator.toLowerCase() !== body.operator.toLowerCase())
    return record(r, 'operator_consent', {
      result: 'failed',
      method: 'operator_signature',
      observed_at: new Date().toISOString(),
      detail: { mock: true, reason: 'signer_mismatch' },
    });
  return record(r, 'operator_consent', {
    result: 'verified',
    method: 'operator_signature',
    observed_at: new Date().toISOString(),
    evidence: [{ kind: 'operator_address', ref: operator }],
    detail: { mock: true },
  });
}

export async function postGithubInstalled(
  token: string,
  body: { installation_id: number; state: string },
): Promise<ApiResult<CheckResponse>> {
  const r = open(token);
  if (!r) return notFound;
  if (r.view.state !== 'participant_action_required') return locked;
  if (!r.view.checks.includes('github_access'))
    return fail(400, 'not_requested', 'GitHub verification was not requested');
  if (body.state.length < 16) return fail(400, 'invalid_request', 'Invalid request');
  if (body.installation_id === MOCK_INSTALLATION_UNAVAILABLE)
    return record(r, 'github_access', {
      result: 'unavailable',
      method: 'github_app_installation',
      observed_at: new Date().toISOString(),
      detail: { mock: true, reason: 'check_failed' },
    });
  const granted = body.installation_id === MOCK_INSTALLATION_GRANTED;
  return record(r, 'github_access', {
    result: granted ? 'verified' : 'failed',
    method: 'github_app_installation',
    observed_at: new Date().toISOString(),
    evidence: [{ kind: 'github_installation', ref: `mock-installation-${body.installation_id}` }],
    detail: granted
      ? { mock: true, repo: r.view.resource_scope.repo, permissions: ['contents:read'] }
      : { mock: true, reason: 'repository_not_granted', repo: r.view.resource_scope.repo },
  });
}

export async function postWalletChallenge(
  token: string,
  body: { address: string; role: 'agent_wallet' },
): Promise<ApiResult<ChallengeResponse>> {
  const r = open(token);
  if (!r) return notFound;
  if (r.view.state !== 'participant_action_required') return locked;
  if (!r.view.checks.includes('agent_wallet_control'))
    return fail(400, 'not_requested', 'This check was not requested');
  if (!isAddress(body.address)) return fail(400, 'invalid_request', 'Invalid request');
  const id = crypto.randomUUID();
  const expiresAt = Date.now() + 5 * 60_000;
  const message = [
    'onleash wallet challenge (MOCK)',
    `Request: ${r.view.request_id}`,
    `Role: ${body.role}`,
    `Address: ${body.address}`,
    `Nonce: ${crypto.randomUUID()}`,
    `Expires: ${new Date(expiresAt).toISOString()}`,
  ].join('\n');
  // A new challenge replaces any earlier one, as in the API.
  r.challenge = { id, address: body.address, message, expiresAt };
  return {
    ok: true,
    data: { challenge_id: id, message, expires_at: new Date(expiresAt).toISOString() },
  };
}

export async function postWalletVerify(
  token: string,
  body: { challenge_id: string; signature: string },
): Promise<ApiResult<CheckResponse>> {
  const r = open(token);
  if (!r) return notFound;
  if (r.view.state !== 'participant_action_required') return locked;
  const challenge = r.challenge;
  // Consumed before verification: one attempt per challenge, including a bad signature.
  r.challenge = null;
  if (!challenge || challenge.id !== body.challenge_id || challenge.expiresAt <= Date.now())
    return fail(
      409,
      'challenge_used_or_expired',
      'Challenge is used, expired or belongs to another request',
    );
  const valid = await verifyMessage({
    address: challenge.address as `0x${string}`,
    message: challenge.message,
    signature: body.signature as `0x${string}`,
  }).catch(() => false);
  const now = Date.now();
  return record(r, 'agent_wallet_control', {
    result: valid ? 'verified' : 'failed',
    method: 'signed_challenge',
    observed_at: new Date(now).toISOString(),
    ...(valid ? { expires_at: new Date(now + 3_600_000).toISOString() } : {}),
    evidence: [{ kind: 'wallet_address', ref: challenge.address }],
    detail: { mock: true },
  });
}
