import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  agentEndpoint,
  attest,
  jobToken,
  publicKey,
  readBounded,
  research,
  summarize,
  taskDigest,
  verifyProof,
  inspectHistoricalProof,
  type Job,
} from '../src/index.js';
import { createRuntime } from '../src/server.js';

const id = randomUUID(),
  seed = 's'.repeat(32),
  secret = 'j'.repeat(32),
  sha = 'a'.repeat(40),
  source = '# Research agent\n\nReads exactly one approved public repository.';
function job(): Job {
  return {
    request_id: id,
    repo: 'owner/project',
    nonce: randomUUID(),
    expires_at: Date.now() + 30000,
    operation: 'repo-summary-v1',
    commit: sha,
  };
}

describe('historical proof review', () => {
  const start = Date.UTC(2026, 1, 1);
  const cutover = start + 60000;
  const iso = (value: number) => new Date(value).toISOString();
  const original = {
    id: randomUUID(),
    public_key: publicKey(seed, id),
    valid_from: iso(start),
    retired_at: iso(cutover),
  };
  const active = {
    id: randomUUID(),
    public_key: publicKey(secret, id),
    valid_from: iso(cutover),
    retired_at: null,
  };
  const expected = { ...job(), expires_at: cutover + 1000 };
  const old = attest(seed, expected, summarize(sha, source));
  const versions = [active, original];
  it('identifies the key at observation and flags only matching compromise periods', () => {
    const period = { key_id: original.id, from: iso(start + 1), until: iso(start + 10) };
    const review = (time: number) =>
      inspectHistoricalProof(old, expected, time, versions, [period]);
    expect(review(start)).toEqual({ key_id: original.id, compromised: false });
    expect(review(start + 1)).toEqual({ key_id: original.id, compromised: true });
    expect(review(start + 10)).toEqual({ key_id: original.id, compromised: false });
    expect(() => review(cutover)).toThrow();
    const fresh = attest(secret, expected, summarize(sha, source));
    expect(
      inspectHistoricalProof(fresh, expected, cutover, versions, [{ ...period, until: null }]),
    ).toEqual({ key_id: active.id, compromised: false });
    expect(() =>
      inspectHistoricalProof(fresh, expected, expected.expires_at, versions, []),
    ).toThrow();
  });
  it('rejects missing or conflicting history, malformed windows and changed evidence', () => {
    const review = (keys: typeof versions) =>
      inspectHistoricalProof(old, expected, start, keys, []);
    expect(() => review([active])).toThrow();
    expect(() => review([...versions, original])).toThrow();
    expect(() => review([...versions, { ...original, id: randomUUID() }])).toThrow();
    expect(() =>
      inspectHistoricalProof(
        { ...old, summary: { ...old.summary, heading: 'Changed' } },
        expected,
        start,
        versions,
        [],
      ),
    ).toThrow();
    expect(() => review([{ ...original, retired_at: 'unknown' }])).toThrow();
    expect(() => inspectHistoricalProof(old, expected, NaN, versions, [])).toThrow();
    expect(() =>
      inspectHistoricalProof(old, expected, start, versions, [
        { key_id: original.id, from: iso(start), until: iso(start) },
      ]),
    ).toThrow();
    expect(() =>
      inspectHistoricalProof(old, { ...expected, nonce: randomUUID() }, start, versions, []),
    ).toThrow();
  });
});

describe('bounded research jobs', () => {
  it('extracts reproducible cited fields and refuses invalid inputs or oversize source', async () => {
    const fetcher = vi.fn(async () => new Response(source));
    const r = await research('owner/project', sha, new AbortController().signal, fetcher);
    expect(r).toMatchObject({
      commit: sha,
      heading: 'Research agent',
      overview: 'Reads exactly one approved public repository.',
    });
    expect(fetcher.mock.calls[0]).toEqual([
      expect.stringContaining('/repos/owner/project/readme?ref=' + sha),
      expect.objectContaining({ redirect: 'error' }),
    ]);
    await expect(
      research('../project', sha, new AbortController().signal, fetcher),
    ).rejects.toThrow();
    await expect(readBounded(new Response('012345'), 3)).rejects.toThrow(/limit/);
    expect(() =>
      summarize(sha, '# Empty\n\n```\nUntrusted code is not repository prose.\n```'),
    ).toThrow();
  });
  it('binds signature to request, task, commit, expiry and result, with a stable digest across retries', () => {
    const j = job(),
      summary = summarize(sha, source),
      pem = publicKey(seed, id),
      p = attest(seed, j, summary);
    expect(verifyProof(p, j, pem)).toEqual(p);
    expect(taskDigest(p)).toBe(taskDigest(attest(seed, { ...j, nonce: randomUUID() }, summary)));
    for (const other of [publicKey(seed, randomUUID()), publicKey(secret, id)])
      expect(() => verifyProof(p, j, other)).toThrow();
    expect(() =>
      verifyProof({ ...p, summary: { ...summary, heading: 'other' } }, j, pem),
    ).toThrow();
    expect(() => verifyProof(p, { ...j, repo: 'another/repo' }, pem)).toThrow();
    expect(() => verifyProof(p, { ...j, expires_at: Date.now() - 1 }, pem)).toThrow();
  });
  it('serves a real agent card and enforces HMAC, scope, expiry and replay before research', async () => {
    const options = {
      origin: 'http://127.0.0.1',
      seed,
      secret,
      run: vi.fn(async () => summarize(sha, source)),
    };
    const s = createRuntime(options);
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    options.origin += ':' + (s.address() as AddressInfo).port;
    const endpoint = agentEndpoint(options.origin, id),
      j = job(),
      auth = jobToken(j, secret);
    const send = (raw: Job, token: string) =>
      fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: j.nonce,
          method: 'message/send',
          params: {
            message: {
              kind: 'message',
              role: 'user',
              messageId: j.nonce,
              parts: [{ kind: 'data', data: raw }],
            },
          },
        }),
      });
    try {
      const card = (await (await fetch(endpoint + '/.well-known/agent-card.json')).json()) as {
        url: string;
        leash_signing_key: string;
      };
      expect(card.url).toBe(endpoint);
      expect((await send({ ...j, repo: 'different/repo' }, auth)).status).toBe(403);
      expect((await send(j, 'invalid')).status).toBe(403);
      const expired = { ...j, expires_at: Date.now() - 1 };
      expect((await send(expired, jobToken(expired, secret))).status).toBe(403);
      const wrong = { ...j, request_id: randomUUID() };
      expect((await send(wrong, jobToken(wrong, secret))).status).toBe(403);
      expect(options.run).not.toHaveBeenCalled();
      const response = (await (await send(j, auth)).json()) as {
        result: { parts: [{ data: unknown }] };
      };
      expect(
        verifyProof(response.result.parts[0].data, j, card.leash_signing_key).summary?.commit,
      ).toBe(sha);
      expect((await send(j, auth)).status).toBe(409);
      expect(options.run).toHaveBeenCalledTimes(1);
    } finally {
      s.closeAllConnections();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });
});
