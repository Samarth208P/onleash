import { randomUUID, createHash } from 'node:crypto';
import { afterEach, vi, it, expect } from 'vitest';
import { integration } from '../src/index.js';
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
