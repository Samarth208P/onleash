import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buildApp } from '../src/app.js';
import { bundledMigrations, connectDatabase, createOrganization, sha256 } from '../src/database.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Account upgrade', () => {
  it('keeps existing grants and activity, binds both proofs and revokes other sessions', async () => {
    const schema = 'test_' + randomUUID().replaceAll('-', '');
    const admin = connectDatabase(url!);
    await admin.unsafe('CREATE SCHEMA ' + schema);
    const sql = connectDatabase(url!, schema);
    const app = buildApp({
      sql,
      publicUrl: 'https://leash.example',
      setupSecret: 's'.repeat(48),
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      githubLogin: { clientId: 'test', clientSecret: 'secret' },
    });
    const post = (path: string, payload: object, token = '') =>
      app.inject({
        method: 'POST',
        url: '/v1/platform/auth/' + path,
        payload,
        headers: { authorization: 'Bearer ' + token },
      });
    const get = (path: string, token: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/platform/' + path,
        headers: { authorization: 'Bearer ' + token },
      });
    try {
      const migrations = bundledMigrations();
      for (const m of migrations.slice(0, 4)) await sql.unsafe(m.migration);
      const org = await createOrganization(sql, 'Owner test');
      const wallet = privateKeyToAccount(generatePrivateKey());
      const agent = randomUUID();
      await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES (${agent},${wallet.address.toLowerCase()},'Research','Reads','https://example.org','test-key')`;
      for (let i = 0; i < 2; i++) {
        const event = randomUUID(),
          grant = randomUUID();
        await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org.organization_id},'{}',now()+interval '1 hour')`;
        await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES (${grant},${agent},${event},'Reader','[]','resource',10,now()+interval '1 hour')`;
        await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason) VALUES (gen_random_uuid(),${grant},'key','hash','read','resource',true,'ok')`;
      }
      for (const m of migrations.slice(4)) await sql.unsafe(m.migration);
      const c = (await post('challenge', { address: wallet.address })).json();
      const login = (
        await post('verify', {
          challenge_id: c.challenge_id,
          signature: await wallet.signMessage({ message: c.message }),
        })
      ).json();
      expect(login.owner_id).toBeTruthy();
      expect((await post('passkeys/enroll/start', {})).statusCode).toBe(401);
      const enrollment = (await post('passkeys/enroll/start', {}, login.token)).json();
      expect(enrollment.options.authenticatorSelection.userVerification).toBe('required');
      const loginOptions = (await post('passkeys/login/start', {})).json();
      expect(loginOptions.options.rpId).toBe('leash.example');
      expect(
        (await post('passkeys/login/finish', { id: enrollment.id, response: { id: 'bad' } }))
          .statusCode,
      ).toBe(403);
      let id = 42;
      vi.stubGlobal('fetch', async (input: string) =>
        Response.json(
          input.endsWith('/user') ? { id, email: 'same@example.org' } : { access_token: 'test' },
        ),
      );
      const github = async (token = '') => {
        const flow = (await post('github/start', { link: !!token }, token)).json();
        const payload = { state: flow.state, verifier: flow.verifier, code: 'abc' };
        expect(
          (await post('github/verify', { ...payload, verifier: 'a'.repeat(43) })).statusCode,
        ).toBe(403);
        const result = await post('github/verify', payload);
        expect((await post('github/verify', payload)).statusCode).toBe(403);
        return result.json();
      };
      const linked = await github(login.token);
      expect(linked.owner_id).toBe(login.owner_id);
      expect((await get('me', login.token)).statusCode).toBe(401);
      const recovered = await github();
      expect(recovered.owner_id).toBe(login.owner_id);
      expect((await get('agents', recovered.token)).json().items[0].id).toBe(agent);
      for (const resource of ['owner/connections', 'owner/activity', 'auth/sessions'])
        expect((await get(resource, recovered.token)).json().items).toHaveLength(2);
      id = 43;
      const stranger = await github();
      expect((await get('agents', stranger.token)).json().items).toEqual([]);
      const link = (
        await post('challenge', { address: wallet.address, link: true }, stranger.token)
      ).json();
      const proof = {
        challenge_id: link.challenge_id,
        signature: await wallet.signMessage({ message: link.message }),
      };
      expect((await post('verify', proof, recovered.token)).statusCode).toBe(403);
      expect((await post('verify', proof, stranger.token)).statusCode).toBe(409);
      await post('sessions/revoke', {}, recovered.token);
      expect((await get('me', linked.token)).statusCode).toBe(401);
      expect((await get('me', stranger.token)).statusCode).toBe(200);
      await sql`UPDATE platform_sessions SET created_at=now()-interval '6 minutes' WHERE token_hash=${sha256(stranger.token)}`;
      expect(
        (await post('challenge', { address: wallet.address, link: true }, stranger.token))
          .statusCode,
      ).toBe(403);
    } finally {
      vi.unstubAllGlobals();
      await app.close();
      await sql.end();
      await admin.unsafe('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  }, 30000);
});
