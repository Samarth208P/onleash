import { recoveryRetention } from '../src/recovery-retention.js';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buildApp } from '../src/app.js';
import { connectDatabase, createOrganization, migrate, sha256 } from '../src/database.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Account recovery', () => {
  it('requires a different enrolled sign-in, disables a lost identity once and preserves tenant scope', async () => {
    const schema = 'recovery_' + randomUUID().replaceAll('-', '');
    const admin = connectDatabase(url!);
    const sql = connectDatabase(url!, schema);
    const app = buildApp({
      sql,
      publicUrl: 'https://leash.example',
      setupSecret: 's'.repeat(48),
      signingKey: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
      githubLogin: { clientId: 'test', clientSecret: 'test' },
    });
    const post = (path: string, payload: object, token = '') =>
      app.inject({
        method: 'POST',
        url: '/v1/platform/auth/' + path,
        payload,
        headers: { authorization: 'Bearer ' + token },
      });
    const wallet = privateKeyToAccount(generatePrivateKey());
    async function login() {
      const c = (await post('challenge', { address: wallet.address })).json();
      return post('verify', {
        challenge_id: c.challenge_id,
        signature: await wallet.signMessage({ message: c.message }),
      });
    }
    let providerId = 42;
    async function github(token = '') {
      const flow = (await post('github/start', { link: !!token }, token)).json();
      return post('github/verify', { state: flow.state, verifier: flow.verifier, code: 'fixture' });
    }

    try {
      await admin`CREATE SCHEMA ${admin(schema)}`;
      await migrate(sql);
      vi.stubGlobal('fetch', async (input: string) =>
        Response.json(input.endsWith('/user') ? { id: providerId } : { access_token: 'fixture' }),
      );
      const initial = (await login()).json();
      const recover = (token: string) =>
        post('recovery', { lost: 'wallet', expected_account: initial.owner_id }, token);
      expect((await recover('')).statusCode).toBe(401);
      expect((await recover(initial.token)).statusCode).toBe(403);
      const linked = (await github(initial.token)).json();
      expect((await recover(linked.token)).statusCode).toBe(403);
      const fresh = (await github()).json();
      const second = (await github()).json();
      const stale = (await github()).json();
      await sql`UPDATE platform_sessions SET created_at=now()-interval '6 minutes' WHERE token_hash=${sha256(stale.token)}`;
      expect((await recover(stale.token)).statusCode).toBe(403);
      providerId = 43;
      const other = (await github()).json();
      expect(
        (await post('recovery', { lost: 'wallet', account_id: initial.owner_id }, other.token))
          .statusCode,
      ).toBe(400);
      expect((await recover(other.token)).statusCode).toBe(403);
      const org = await createOrganization(sql, 'Recovery fixture');
      await sql`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org.organization_id},${initial.owner},'member'),(${org.organization_id},${other.owner},'owner')`;
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at,parent_session_id) SELECT 'delegated',${'org:' + org.organization_id},expires_at,id FROM platform_sessions WHERE token_hash=${sha256(linked.token)}`;
      for (const { owner } of [initial, other])
        await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key) VALUES(gen_random_uuid(),${owner},'Research','Reads','https://example.org',${randomUUID()})`;
      const resources = () =>
        Promise.all([
          sql`SELECT * FROM platform_agents ORDER BY id`,
          sql`SELECT * FROM platform_memberships ORDER BY subject`,
        ]);
      const before = await resources();
      const race = await Promise.all([recover(fresh.token), recover(second.token)]);
      expect(race.filter((r) => r.statusCode === 200)).toHaveLength(1);
      expect(race.some((r) => [401, 403].includes(r.statusCode))).toBe(true);
      expect(await resources()).toEqual(before);
      expect(await sql`SELECT owner FROM platform_sessions`).toEqual([{ owner: other.owner }]);
      expect((await login()).statusCode).toBe(403);
      providerId = 42;
      expect((await github()).json().owner_id).toBe(initial.owner_id);
      const audit =
        await sql`SELECT outcome,proof FROM platform_recovery_events WHERE account_id=${initial.owner_id} ORDER BY created_at`;
      expect(audit).toEqual([
        { outcome: 'suspended', proof: 'wallet' },
        { outcome: 'suspended', proof: null },
        { outcome: 'disabled', proof: 'github' },
      ]);
      await expect(sql`DELETE FROM platform_recovery_events`).rejects.toThrow();
      const account = initial.owner_id;
      const apply = () => recoveryRetention(sql, account, { mode: 'apply', hold: false, batch: 1 });
      const first = randomUUID();
      await sql`INSERT INTO platform_recovery_events(id,account_id,lost,proof,outcome,created_at) VALUES
        (${first},${account},'wallet',null,'suspended',now()-interval '721 hours'),
        (gen_random_uuid(),${account},'wallet',null,'suspended',now()-interval '720 hours'),
        (gen_random_uuid(),${account},'github','wallet','disabled',now()-interval '721 hours'),
        (gen_random_uuid(),${other.owner_id},'wallet',null,'suspended',now()-interval '721 hours')`;
      await expect(recoveryRetention(sql, account, { mode: 'apply' })).rejects.toThrow('hold');
      await expect(recoveryRetention(sql, account, { batch: 0 })).rejects.toThrow('batch');
      await expect(sql`DELETE FROM platform_recovery_events WHERE id=${first}`).rejects.toThrow();
      await expect(
        sql.begin(async (tx) => {
          await tx`SELECT set_config('onleash.recovery_retention',${account},true)`;
          await tx`DELETE FROM platform_recovery_events WHERE outcome='disabled' AND lost='github'`;
        }),
      ).rejects.toMatchObject({ code: '23514' });
      expect(await recoveryRetention(sql, account)).toEqual({ applied: false, claims: 2 });
      await sql.begin(async (tx) => {
        await tx`SELECT id FROM platform_recovery_events WHERE id=${first} FOR UPDATE`;
        expect((await apply()).claims).toBe(1);
        expect((await apply()).claims).toBe(0);
      });
      expect((await apply()).claims).toBe(1);
      expect((await recoveryRetention(sql, other.owner_id)).claims).toBe(1);
      expect(
        await sql`SELECT id FROM platform_recovery_events WHERE account_id=${account}`,
      ).toHaveLength(4);
      expect((await login()).statusCode).toBe(403);
    } finally {
      vi.unstubAllGlobals();
      await app.close();
      await sql.end();
      await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
      await admin.end();
    }
  }, 30000);
});
