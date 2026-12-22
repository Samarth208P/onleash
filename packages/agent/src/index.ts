import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from 'node:crypto';
import { z } from 'zod';

const repository = z
  .string()
  .max(201)
  .regex(/^[\w.-]+\/[\w.-]+$/)
  .refine((r) => r.split('/').every((s) => s !== '.' && s !== '..'));
export const jobSchema = z
  .object({
    request_id: z.string().uuid(),
    repo: repository,
    nonce: z.string().uuid(),
    expires_at: z.number().int().safe(),
    operation: z.enum(['probe', 'repo-summary-v1']),
    commit: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .nullable(),
  })
  .strict()
  .refine((job) => (job.operation === 'probe') === (job.commit === null));
export type Job = z.infer<typeof jobSchema>;
export const summarySchema = z
  .object({
    commit: z.string().regex(/^[a-f0-9]{40}$/),
    readme_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    heading: z.string().min(1).max(200),
    overview: z.string().min(1).max(600),
  })
  .strict();
export type Summary = z.infer<typeof summarySchema>;
export const proofSchema = z
  .object({
    job: jobSchema,
    summary: summarySchema.nullable(),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();
export type Proof = z.infer<typeof proofSchema>;

export function agentEndpoint(origin: string, requestId: string) {
  z.string().uuid().parse(requestId);
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
  )
    throw Error('Trusted HTTPS runtime origin required');
  return origin + '/agents/' + requestId;
}
export function jobToken(job: Job, secret: string) {
  return createHmac('sha256', secret)
    .update('leash-runtime-job-v1\n' + JSON.stringify(jobSchema.parse(job)))
    .digest('base64url');
}
function key(seed: string, requestId: string) {
  const der = Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'),
    createHmac('sha256', seed)
      .update('leash-agent-ed25519-v1\n' + requestId)
      .digest(),
  ]);
  return createPrivateKey({ key: der, type: 'pkcs8', format: 'der' });
}
export function publicKey(seed: string, requestId: string) {
  return createPublicKey(key(seed, requestId)).export({ format: 'pem', type: 'spki' }).toString();
}
function payload(job: Job, summary: Summary | null) {
  return Buffer.from(
    'Leash research proof v1\n' +
      JSON.stringify({
        job: jobSchema.parse(job),
        summary: summary && summarySchema.parse(summary),
      }),
  );
}
export function attest(seed: string, job: Job, summary: Summary | null): Proof {
  return {
    job,
    summary,
    signature: sign(null, payload(job, summary), key(seed, job.request_id)).toString('base64url'),
  };
}
export function verifyProof(raw: unknown, expected: Job, pem: string, now = Date.now()): Proof {
  const proof = proofSchema.parse(raw);
  if (
    JSON.stringify(proof.job) !== JSON.stringify(jobSchema.parse(expected)) ||
    expected.expires_at <= now ||
    (expected.operation === 'probe') !== (proof.summary === null) ||
    (proof.summary && proof.summary.commit !== expected.commit) ||
    createPublicKey(pem).asymmetricKeyType !== 'ed25519' ||
    !verify(null, payload(proof.job, proof.summary), pem, Buffer.from(proof.signature, 'base64url'))
  )
    throw Error('Invalid agent proof');
  return proof;
}

type KeyVersion = { id: string; public_key: string; valid_from: string; retired_at: string | null };
type CompromisePeriod = { key_id: string; from: string; until: string | null };

function windowContains(start: string, end: string | null, at: number) {
  const from = Date.parse(start);
  const until = end === null ? Infinity : Date.parse(end);
  if (
    !Number.isFinite(from) ||
    new Date(from).toISOString() !== start ||
    (end !== null && (!Number.isFinite(until) || new Date(until).toISOString() !== end)) ||
    from >= until
  )
    throw Error('Invalid key window');
  return from <= at && at < until;
}

/** Offline evidence review only. Supply the archived job, independently recorded
 * observation time and trusted history for that agent. Never authorize work here.
 */
export function inspectHistoricalProof(
  raw: unknown,
  expected: Job,
  observedAt: number,
  versions: readonly KeyVersion[],
  incidents: readonly CompromisePeriod[],
) {
  if (!Number.isSafeInteger(observedAt) || observedAt > Date.now())
    throw Error('Invalid observation time');
  const ids = new Set<string>();
  const matches = versions.filter((version) => {
    if (!version.id || ids.has(version.id)) throw Error('Invalid key identifier');
    ids.add(version.id);
    return windowContains(version.valid_from, version.retired_at, observedAt);
  });
  if (matches.length !== 1) throw Error('Missing or ambiguous key history');
  const issuer = matches[0]!;
  verifyProof(raw, expected, issuer.public_key, observedAt);
  let compromised = false;
  for (const incident of incidents) {
    if (!incident.key_id) throw Error('Missing incident key');
    if (windowContains(incident.from, incident.until, observedAt) && incident.key_id === issuer.id)
      compromised = true;
  }
  return { key_id: issuer.id, compromised };
}

export function taskDigest(proof: Proof) {
  if (!proof.summary) throw Error('No task result');
  return (
    '0x' +
    createHash('sha256')
      .update(
        'Leash repo-summary-v1 result\n' +
          JSON.stringify({
            request_id: proof.job.request_id,
            repo: proof.job.repo,
            summary: summarySchema.parse(proof.summary),
          }),
      )
      .digest('hex')
  );
}

/** Enforce size while streaming. A lying or absent Content-Length is not a budget. */
export async function readBounded(response: Response, limit: number) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error('Dependency unavailable');
  }
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw Error('Response exceeds size limit');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await reader.cancel();
  }
}
async function githubRead(
  repo: string,
  path: string,
  accept: string,
  size: number,
  signal: AbortSignal,
  fetcher: typeof fetch,
) {
  repository.parse(repo);
  return readBounded(
    await fetcher('https://api.github.com/repos/' + repo + path, {
      headers: { accept, 'user-agent': 'leash-repo-summary' },
      redirect: 'error',
      signal,
    }),
    size,
  );
}
export async function currentRevision(
  repo: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
) {
  return z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .parse(
      (
        await githubRead(repo, '/commits/HEAD', 'application/vnd.github.sha', 128, signal, fetcher)
      ).trim(),
    );
}
export async function research(
  repo: string,
  commit: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<Summary> {
  z.string()
    .regex(/^[a-f0-9]{40}$/)
    .parse(commit);
  const body = await githubRead(
    repo,
    '/readme?ref=' + commit,
    'application/vnd.github.raw+json',
    131072,
    signal,
    fetcher,
  );
  return summarize(commit, body);
}
export class InsufficientReadme extends Error {}

export function summarize(commit: string, body: string): Summary {
  let fenced = false;
  const headings: string[] = [],
    prose: string[] = [];
  for (const line of body.split(/\r?\n/).map((s) => s.trim())) {
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || !line || /^[<!|[\]{}]/.test(line)) continue;
    const heading = /^#{1,6}\s+(.+)/.exec(line);
    if (heading) {
      headings.push(heading[1]!);
      continue;
    }
    if (/^[\p{L}\p{N}*]/u.test(line) && line.length >= 20) prose.push(line);
  }
  if (!headings.length || !prose.length)
    throw new InsufficientReadme('README requires a heading and introductory prose');
  return summarySchema.parse({
    commit,
    readme_sha256: createHash('sha256').update(body).digest('hex'),
    heading: headings[0]?.slice(0, 200),
    overview: prose.slice(0, 2).join(' ').slice(0, 600),
  });
}
