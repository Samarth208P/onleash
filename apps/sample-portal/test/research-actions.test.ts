import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => jar }));
import { readResearchJob, startResearchJob, useEventResource } from '../src/app/connect/actions';

const connection = '00000000-0000-4000-8000-000000000001';
const jobId = '00000000-0000-4000-8000-000000000002';
const operation = '00000000-0000-4000-8000-000000000003';
const job = {
  id: jobId,
  connection_id: connection,
  agent_id: '00000000-0000-4000-8000-000000000004',
  repo: 'owner/repo',
  state: 'queued',
  created_at: '2026-12-05T00:00:00Z',
  updated_at: '2026-12-05T00:00:00Z',
  result: null,
  error: null,
};
beforeEach(() => {
  for (const [key, value] of Object.entries({
    LEASH_API_URL: 'https://api.example.com',
    LEASH_WEB_URL: 'https://web.example.com',
    LEASH_PORTAL_URL: 'https://portal.example.com',
    LEASH_ORGANIZATION_KEY: 'leash_' + 'K'.repeat(43),
    LEASH_EVENT_ID: '00000000-0000-4000-8000-000000000005',
    LEASH_EVENT_ROLE: 'Researcher',
    LEASH_EVENT_RESOURCE: 'github:owner/repo',
    LEASH_EVENT_ACTION: 'research:run',
  }))
    vi.stubEnv(key, value);
  jar.get.mockReturnValue({
    value: JSON.stringify({ connection_id: connection, access_token: 'T'.repeat(43) }),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(job)),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('protected event resource', () => {
  it('withholds previously allowed content when the API goes offline before revocation', async () => {
    const authorize = vi.fn(async () =>
      Response.json({ allowed: true, reason: 'allowed', replay: false, decision_id: operation }),
    );
    vi.stubGlobal('fetch', authorize);
    expect(await useEventResource()).toMatchObject({
      ok: true,
      content: expect.stringContaining('github:owner/repo'),
    });

    authorize.mockRejectedValueOnce(new TypeError('Offline'));
    expect(await useEventResource()).toEqual({
      ok: false,
      error: 'Access is unavailable. No protected content was returned.',
    });
    expect(authorize).toHaveBeenCalledTimes(2);
  });
});

describe('protected research server actions', () => {
  it('starts a job using the server cookie and a stable idempotency key', async () => {
    expect(await startResearchJob(operation)).toEqual({ ok: true, job });
    expect(fetch).toHaveBeenCalledWith(
      new URL('https://api.example.com/v1/platform/jobs'),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'idempotency-key': operation }),
        body: JSON.stringify({ connection_id: connection, access_token: 'T'.repeat(43) }),
      }),
    );
    expect(jar.set).toHaveBeenCalledWith(
      'leash-portal-job',
      jobId,
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('rechecks connection authority using the protected result route', async () => {
    expect(await readResearchJob(jobId)).toEqual({ ok: true, job });
    expect(fetch).toHaveBeenCalledWith(
      new URL(`https://api.example.com/v1/platform/jobs/${jobId}/result`),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ connection_id: connection, access_token: 'T'.repeat(43) }),
      }),
    );
  });

  it('retries an uncertain connect-and-run enqueue with its original operation key', async () => {
    jar.get.mockImplementation((name: string) => ({
      value:
        name === 'leash-portal-job-start'
          ? 'connect:' + 'S'.repeat(43)
          : JSON.stringify({ connection_id: connection, access_token: 'T'.repeat(43) }),
    }));
    expect((await startResearchJob(operation)).ok).toBe(true);
    expect(fetch).toHaveBeenLastCalledWith(
      expect.any(URL),
      expect.objectContaining({
        headers: expect.objectContaining({ 'idempotency-key': 'connect:' + 'S'.repeat(43) }),
      }),
    );
    expect(jar.set).toHaveBeenCalledWith(
      'leash-portal-job-start',
      '',
      expect.objectContaining({ maxAge: 0 }),
    );
  });

  it('returns no result after revocation or when the API mismatches the connection', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response('{}', { status: 403 }));
    expect(await readResearchJob(jobId)).toMatchObject({ ok: false });
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...job, connection_id: operation }));
    expect(await readResearchJob(jobId)).toMatchObject({ ok: false });
  });

  it('cannot turn a read-only event into research or choose a repository from client input', async () => {
    vi.stubEnv('LEASH_EVENT_ACTION', 'tasks:read');
    expect(await startResearchJob(operation)).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails closed on malformed cookies and invalid job identifiers', async () => {
    jar.get.mockReturnValue({ value: '{}' });
    expect(await startResearchJob(operation)).toMatchObject({ ok: false });
    expect(await readResearchJob('../jobs')).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });
});
