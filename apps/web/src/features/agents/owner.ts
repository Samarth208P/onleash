import { decisionFileSize } from '@leash/shared';
import type { PlatformDecision } from '@leash/shared';

export function canPair(connection: {
  active: boolean;
  resource: string;
  permissions: string[];
  github_bound?: boolean | null;
}) {
  return (
    connection.active &&
    connection.github_bound !== false &&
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
  organization_id?: string;
  initiator?: 'paired_mcp' | 'integration';
  max_calls?: number;
  used_calls?: number;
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
  return (request.state === 'pending' || request.state === 'approved') &&
    !(Date.parse(request.expires_at) > now)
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
type ExportRow = Pick<PlatformDecision, 'id' | 'action' | 'allowed' | 'created_at'>;
export const exportLimit = decisionFileSize;
function activityFile(format: 'csv' | 'json') {
  const parts = [format === 'csv' ? 'id,action,allowed,created_at' : '['];
  const cell = (value: unknown) =>
    '"' +
    String(value)
      .replace(/^(?=[\t\r]|\s*[=+@-])/, "'")
      .replaceAll('"', '""') +
    '"';
  return {
    append(rows: ExportRow[]) {
      if (!rows.length) return;
      const entries = rows.map(({ id, action, allowed, created_at }) => ({
        id,
        action,
        allowed,
        created_at,
      }));
      if (format === 'csv') {
        parts.push(
          '\r\n',
          entries.map((row) => Object.values(row).map(cell).join(',')).join('\r\n'),
        );
      } else {
        if (parts.length > 1) parts.push(',');
        parts.push(entries.map((row) => JSON.stringify(row)).join(','));
      }
    },
    finish() {
      if (format === 'json') parts.push(']');
      return parts;
    },
  };
}

export function exportActivity(rows: ExportRow[], format: 'csv' | 'json') {
  const file = activityFile(format);
  file.append(rows);
  return file.finish().join('');
}

type DecisionWindow = { from: string; to: string; allowed: number; denied: number };
type DecisionPage = { items: ExportRow[]; next_cursor: string | null };

export class ExportRateLimit extends Error {}

export async function exportRequest<T>(
  request: () => Promise<T>,
  signal: AbortSignal,
  waiting: (state: boolean) => void,
) {
  signal.throwIfAborted();
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof ExportRateLimit)) throw error;
    signal.throwIfAborted();
    waiting(true);
    // The API resets each bucket every UTC minute. Retry the same read once.
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, 61000);
      signal.addEventListener('abort', abort, { once: true });
    });
    signal.throwIfAborted();
    waiting(false);
    return request();
  }
}

export async function exportPeriod(
  root: string,
  period: DecisionWindow,
  format: 'csv' | 'json',
  fetchPage: (path: string) => Promise<DecisionPage>,
  progress: (count: number) => void,
  part?: { after: string | null; last: string },
) {
  if (period.allowed + period.denied > exportLimit)
    throw Error('Choose a smaller period to export up to 20,000 decisions.');
  const path = root + '/export?from=' + period.from + '&to=' + period.to;
  const seen = new Set<string>();
  const file = activityFile(format);
  const changed = () => Error('History changed. Refresh results before downloading again.');
  const start = Date.parse(period.from),
    end = Date.parse(period.to);
  let allowed = 0;
  let cursor: string | null = part?.after ?? null;
  do {
    const page: DecisionPage = await fetchPage(path + (cursor ? '&cursor=' + cursor : ''));
    if (!page.items.length && page.next_cursor) throw changed();
    for (const row of page.items) {
      const time = Date.parse(row.created_at);
      if (seen.has(row.id) || !(time >= start && time < end)) throw changed();
      seen.add(row.id);
      if (row.allowed) allowed++;
    }
    if (allowed > period.allowed || seen.size - allowed > period.denied) throw changed();
    file.append(page.items);
    progress(seen.size);
    if (part && seen.size === period.allowed + period.denied) {
      if (page.items.at(-1)?.id !== part.last) throw changed();
      break;
    }
    cursor = page.next_cursor;
  } while (cursor);
  if (allowed !== period.allowed || seen.size - allowed !== period.denied) throw changed();
  return file.finish();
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
