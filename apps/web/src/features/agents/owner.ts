import type { PlatformDecision } from '@leash/shared';

export function canPair(connection: { active: boolean; resource: string; permissions: string[] }) {
  return (
    connection.active &&
    connection.resource.startsWith('github:') &&
    connection.permissions.some((permission) =>
      ['github:comment', 'github:issue', 'github:repo'].includes(permission),
    )
  );
}
export type Challenge = { challenge_id: string; expires_at: string; message: string };
export function rotationPayload(fields: FormData, challenge: Challenge | null, now: number) {
  const value = (key: string) => String(fields.get(key) ?? '').trim();
  if (!challenge) {
    const public_key = value('public_key');
    if (
      !/^-----BEGIN PUBLIC KEY-----\s+[a-zA-Z0-9+/=\s]+-----END PUBLIC KEY-----$/.test(public_key)
    )
      throw Error('Paste only the new Ed25519 public key in PEM format.');
    return { public_key };
  }
  if (!(Date.parse(challenge.expires_at) > now))
    throw Error('This challenge expired. Start again for a new message.');
  const signature = value('signature'),
    previous_signature = value('previous_signature');
  if (![signature, previous_signature].every((s) => /^[a-zA-Z0-9_-]{86}$/.test(s)))
    throw Error('Use two unpadded base64url Ed25519 signatures.');
  return { challenge_id: challenge.challenge_id, signature, previous_signature };
}
export type Proposal = {
  id: string;
  agent_name: string;
  organization_name: string;
  action: string;
  repo: string;
  issue: number | null;
  body: string | null;
  state: string;
  expires_at: string;
  digest: string;
  receipt: { url: string; id: number } | null;
};
export function sample(
  now: number,
  body = 'The setup guide references Node 18. This package requires Node 22.',
) {
  return {
    id: 'sample-' + now,
    agent_name: 'Scout',
    organization_name: 'Docs assistant',
    action: 'github:comment',
    repo: 'acme/docs',
    issue: 42,
    body,
    state: 'pending',
    expires_at: new Date(now + 300000).toISOString(),
    digest: '',
    receipt: null,
    revoked: false,
  };
}
export function status(request: Proposal, now: number) {
  return request.state === 'pending' && !(Date.parse(request.expires_at) > now)
    ? 'expired'
    : request.state;
}
export function decide(
  request: ReturnType<typeof sample>,
  choice: 'approve' | 'reject' | 'revoke',
  now: number,
) {
  const state = status(request, now);
  return {
    ...request,
    revoked: request.revoked || choice === 'revoke',
    state:
      state !== 'pending'
        ? state
        : choice === 'revoke'
          ? 'cancelled'
          : choice === 'approve'
            ? 'verified'
            : 'rejected',
  };
}
export function exportActivity(rows: PlatformDecision[], format: 'csv' | 'json') {
  const entries = rows.map(({ id, action, allowed, created_at }) => ({
    id,
    action,
    allowed,
    created_at,
  }));
  if (format === 'json') return JSON.stringify(entries, null, 2);
  const cell = (value: unknown) =>
    '"' +
    String(value)
      .replace(/^(?=\s*[=+@-])/, "'")
      .replaceAll('"', '""') +
    '"';
  return [
    'id,action,allowed,created_at',
    ...entries.map((row) => Object.values(row).map(cell).join(',')),
  ].join('\r\n');
}
export function metricsPath(id: string, from: string, to: string) {
  const start = Date.parse(from),
    end = Date.parse(to);
  if (!(start <= end)) throw Error('Choose a valid start and end date.');
  return (
    '/agents/' +
    id +
    '/metrics?from=' +
    new Date(start).toISOString() +
    '&to=' +
    new Date(end + 86400000).toISOString()
  );
}
