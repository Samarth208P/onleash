import { expect, test } from '@playwright/test';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { temporaryOwner } from '../../apps/web/test/owner-wallet.mjs';
import { buildApp } from '../../apps/api/dist/app.js';
import { connectDatabase, migrate } from '../../apps/api/dist/database.js';

test('@passkey a verified passkey can sign in, then be retired while preserving wallet recovery', async ({
  page,
  context,
}) => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['localhost', '127.0.0.1'].includes(url.hostname))
    throw Error('Use local disposable PostgreSQL');
  const schema = 'passkey_' + randomUUID().replaceAll('-', '');
  const admin = connectDatabase(url.href);
  const sql = connectDatabase(url.href, schema);
  const origin = 'https://passkey.example.test';
  const app = buildApp({
    sql,
    publicUrl: origin,
    githubLogin: { clientId: 'test', clientSecret: 'test', webOrigin: origin },
    setupSecret: 's'.repeat(40),
    signingKey: generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
      .toString(),
  });
  let address: string;
  const post = (path: string, payload: object = {}, token = '') =>
    fetch(address + '/v1/platform/auth/' + path, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
    });
  const owner = temporaryOwner();
  async function login() {
    const challenge = await (await post('challenge', { address: owner.address })).json();
    const result = await post('verify', {
      challenge_id: challenge.challenge_id,
      signature: await owner.signMessage({ message: challenge.message }),
    });
    expect(result.status).toBe(200);
    return result.json();
  }
  async function enrollment(ownerToken: string) {
    const { id, options } = await (await post('passkeys/enroll/start', {}, ownerToken)).json();
    const response = await page.evaluate(async (input) => {
      const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(input);
      const key = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential;
      return key.toJSON();
    }, options);
    const enroll = () => post('passkeys/enroll/finish', { id, response }, ownerToken);
    return { response, enroll };
  }
  async function authenticate() {
    const { id, options } = await (await post('passkeys/login/start')).json();
    const response = await page.evaluate(async (input) => {
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(input);
      const key = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential;
      return key.toJSON();
    }, options);
    return post('passkeys/login/finish', { id, response });
  }
  try {
    await admin.unsafe('CREATE SCHEMA ' + schema);
    await migrate(sql);
    address = await app.listen({ host: '127.0.0.1', port: 0 });
    await page.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Local passkey test</title>' }),
    );
    await page.goto(origin);
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    const account = await login();
    const { response, enroll } = await enrollment(account.token);
    expect((await enroll()).status).toBe(200);
    expect((await enroll()).status).toBe(403);
    await post('logout', {}, account.token);
    const signedIn = await authenticate();
    expect(signedIn.status).toBe(200);
    const { owner: signedOwner, token: initialToken } = await signedIn.json();
    let token = initialToken;
    expect(signedOwner).toBe(account.owner);
    const list = async () => (await (await post('passkeys/list', {}, token)).json()).items;
    expect(await list()).toEqual([expect.objectContaining({ credential_id: response.id })]);
    const remove = () => post('passkeys/remove', { credential_id: response.id }, token);
    // Simulate a legacy account without any remaining linked provider.
    await sql`DELETE FROM platform_identities WHERE account_id=${account.owner_id}`;
    expect((await remove()).status).toBe(409);
    expect(await list()).toHaveLength(1);
    await sql`INSERT INTO platform_identities(account_id,provider,provider_id) VALUES (${account.owner_id},'wallet',${account.owner})`;
    // Exercise recovery with the live passkey. A disabled provider cannot count as a fallback.
    await sql`INSERT INTO platform_identities(account_id,provider,provider_id) VALUES (${account.owner_id},'github','42')`;
    const recover = (lost: string) =>
      post('recovery', { lost, expected_account: account.owner_id }, token);
    expect((await recover('github')).status).toBe(200);
    expect((await post('passkeys/list', {}, token)).status).toBe(403);
    token = (await (await authenticate()).json()).token;
    await sql`DELETE FROM platform_identities WHERE account_id=${account.owner_id} AND provider='wallet'`;
    expect((await remove()).status).toBe(409);
    await sql`INSERT INTO platform_identities(account_id,provider,provider_id) VALUES (${account.owner_id},'wallet',${account.owner})`;
    expect((await remove()).status).toBe(200);
    expect((await recover('wallet')).status).toBe(403);
    expect(await list()).toEqual([]);
    await post('logout', {}, token);
    expect((await authenticate()).status).toBe(403);
    const restored = await login();
    expect(restored.owner_id).toBe(account.owner_id);
    const replacement = await enrollment(restored.token);
    expect((await replacement.enroll()).status).toBe(200);
    const active = await authenticate();
    expect(active.status).toBe(200);
    const passkeyToken = (await active.json()).token;
    const profile = await post(
      'profile-export',
      { expected_account: account.owner_id },
      passkeyToken,
    );
    expect(profile.status).toBe(200);
    expect(await profile.text()).not.toContain(replacement.response.id);
    const closed = await post(
      'delete-account',
      { expected_account: account.owner_id, confirm: true },
      passkeyToken,
    );
    expect(closed.status).toBe(200);
    expect((await post('passkeys/list', {}, restored.token)).status).toBe(403);
    // The authenticator still signs. The closed account must reject that proof.
    expect((await authenticate()).status).toBe(403);
    expect(await sql`SELECT 1 FROM platform_sessions WHERE owner=${account.owner}`).toHaveLength(0);
  } finally {
    app.server.closeAllConnections?.();
    await app.close();
    await sql.end({ timeout: 5 });
    await admin.unsafe('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end({ timeout: 5 });
  }
});
