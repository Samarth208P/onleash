import { randomUUID, createHash } from 'node:crypto';
import { afterEach, vi, it, expect } from 'vitest';
import { integration, matchesCommentReceipt } from '../src/index.js';

it('binds comment evidence to the reviewed action and an independent provider read', () => {
  const expected = {
    id: randomUUID(),
    connection_id: randomUUID(),
    digest: 'a'.repeat(64),
    appId: 12,
    proposal: {
      action: 'github:comment',
      repo: 'example/docs',
      issue: 7,
      body: 'Reviewed text',
    } as const,
  };
  const receipt = { id: 34, url: 'https://github.com/example/docs/issues/7#issuecomment-34' };
  const status = { ...expected, state: 'verified', expires_at: '2026-01-01T00:00:00Z', receipt };
  const comment = {
    id: 34,
    issue_url: 'https://api.github.com/repos/example/docs/issues/7',
    performed_via_github_app: { id: 12 },
    body: 'Reviewed text\n\n<!-- onleash:' + expected.id + ' -->',
  };
  expect(matchesCommentReceipt(expected, status, comment)).toBe(true);
  for (const patch of [
    { id: randomUUID() },
    { connection_id: randomUUID() },
    { digest: 'b'.repeat(64) },
    { state: 'unknown' },
    { receipt: null },
    { receipt: { ...receipt, id: 35 } },
    { receipt: { ...receipt, url: receipt.url.replace('/7#', '/8#') } },
  ])
    expect(matchesCommentReceipt(expected, { ...status, ...patch }, comment)).toBe(false);
  for (const patch of [
    { id: 35 },
    { issue_url: comment.issue_url + '0' },
    { performed_via_github_app: { id: 13 } },
    { body: comment.body + ' ' },
    { body: expected.proposal.body },
    { body: comment.body.replace(expected.id, randomUUID()) },
  ])
    expect(matchesCommentReceipt(expected, status, { ...comment, ...patch })).toBe(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it('binds the callback to state, issuer and S256 challenge and scopes status', async () => {
  const api = 'https://api.example',
    uri = 'http://127.0.0.1:8744/callback';
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ id: randomUUID(), expires_at: new Date().toISOString() }),
    )
    .mockResolvedValueOnce(
      Response.json({
        connection_id: randomUUID(),
        access_token: 'a'.repeat(43),
        expires_at: new Date().toISOString(),
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        id: randomUUID(),
        connection_id: randomUUID(),
        state: 'pending',
        digest: 'a'.repeat(64),
        receipt: null,
        expires_at: new Date().toISOString(),
      }),
    );
  vi.stubGlobal('fetch', request);
  const client = integration(api, 'key');
  const session = await client.pair('https://web.example', randomUUID(), 'Docs', uri);
  const params = JSON.parse(request.mock.calls[0]![1].body);
  const callback = uri + '?code=abc&iss=' + api + '&state=';
  for (const extra of ['&state=x', '&iss=x', '&code=x', '&error=access_denied']) {
    await expect(session.finish(callback + params.state + extra)).rejects.toThrow();
  }
  expect(request).toHaveBeenCalledTimes(1);
  await expect(session.finish(callback + 'bad')).rejects.toThrow();
  await expect(
    session.finish(callback.replace('api.example', 'other.example') + params.state),
  ).rejects.toThrow();
  const credentials = await session.finish(callback + params.state);
  expect(
    createHash('sha256')
      .update(JSON.parse(request.mock.calls[1]![1].body).code_verifier)
      .digest('base64url'),
  ).toBe(params.code_challenge);
  await expect(client.connect(credentials).status(randomUUID())).rejects.toThrow(
    'Action unavailable',
  );
});
it('rejects mismatched actions and malformed receipts on the same connection', async () => {
  const id = randomUUID(),
    connection_id = randomUUID();
  const client = integration('https://api.example', 'key').connect({
    connection_id,
    access_token: 'a'.repeat(43),
  });
  const receipt = { id: 42, url: 'https://github.com/acme/docs' };
  const valid = {
    id,
    connection_id,
    state: 'verified',
    receipt,
    digest: 'b'.repeat(64),
    expires_at: new Date().toISOString(),
  };
  for (const bad of [
    { id: randomUUID() },
    { receipt: null },
    { digest: 'x'.repeat(64) },
    { state: 'failed' },
    { receipt: { ...receipt, id: 1.5 } },
    { receipt: { ...receipt, url: 'https://example.org' } },
  ]) {
    vi.stubGlobal('fetch', async () => Response.json({ ...valid, ...bad }));
    await expect(client.status(id)).rejects.toThrow();
  }
  vi.stubGlobal('fetch', async () => Response.json(valid));
  await expect(client.status(id)).resolves.toEqual(valid);
});

it('permits only a fresh server decision for the exact operation', async () => {
  const token = { connection_id: randomUUID(), access_token: 'a'.repeat(43) };
  const operation = { action: 'reports:read', resource: 'report:monthly' };
  const id = randomUUID();
  const allow = { decision_id: randomUUID(), allowed: true, reason: 'allowed', replay: false };
  const post = vi.fn();
  vi.stubGlobal('fetch', post);
  const client = integration('https://api.example', 'test-key').connect(token);
  await expect(
    integration('https://api.example').connect(token).authorize(operation, id),
  ).rejects.toThrow();
  await expect(client.authorize(operation, 'short')).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  for (const [patch, allowed] of [
    [{}, true],
    [{ replay: true }, false],
    [{ reason: 'inactive' }, false],
    [{ allowed: false }, false],
  ] as const) {
    post.mockResolvedValueOnce(Response.json({ ...allow, ...patch }));
    expect((await client.authorize(operation, id)).allowed).toBe(allowed);
  }
  const [url, init] = post.mock.calls[0]!;
  expect(url).toBe('https://api.example/v1/platform/authorize');
  expect(init.headers).toMatchObject({ authorization: 'Bearer test-key', 'idempotency-key': id });
  expect(JSON.parse(init.body)).toEqual({ ...operation, ...token });
  post.mockResolvedValueOnce(Response.json({ allowed: true }));
  await expect(client.authorize(operation, id)).rejects.toThrow();
  post.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(client.authorize(operation, id)).rejects.toThrow();
});
