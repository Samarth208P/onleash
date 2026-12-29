import { recoveryRetention } from '../src/recovery-retention.js';
import { retentionCommand } from '../src/retention-command.js';
import { suspendGithubLogin } from '../src/provider-suspension.js';
import { releaseRegistration } from '../src/registration-review.js';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buildApp } from '../src/app.js';
import { connectDatabase, createOrganization, migrate, sha256 } from '../src/database.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Account recovery', () => {
  it('reviews aged sign-in restrictions without disclosing or removing them', async () => {
    const schema = 'review_' + randomUUID().replaceAll('-', '');
    const admin = connectDatabase(url!);
    const sql = connectDatabase(url!, schema);
    try {
      await admin.unsafe('CREATE SCHEMA ' + schema);
      await migrate(sql);
      const account = randomUUID(),
        other = randomUUID();
      await sql`INSERT INTO platform_accounts(id,subject,deleted_at) VALUES
        (${account},'private-owner',now()-interval '336 hours'),
        (${other},'other-owner',now()-interval '335 hours')`;
      await sql`INSERT INTO platform_identities(account_id,provider,provider_id) VALUES
        (${account},'github',${'deleted:' + sha256('github:42')}),
        (${account},'wallet','unredacted-fixture'),
        (${other},'github',${'deleted:' + sha256('github:43')})`;
      await sql`INSERT INTO platform_recovery_events(account_id,lost,proof,outcome,created_at) VALUES
        (${account},'github','wallet','disabled',now()-interval '336 hours'),
        (${account},'wallet','github','disabled',now()-interval '335 hours'),
        (${account},'wallet',NULL,'suspended',now()-interval '900 hours')`;
      await sql`INSERT INTO platform_provider_suspensions(account_id,case_id,created_at) VALUES
        (${account},${randomUUID()},now()-interval '335 hours'),
        (${other},${randomUUID()},now()-interval '336 hours')`;
      for (const closed of [account, other]) {
        await expect(
          releaseRegistration(sql, [closed, 'github', 'CASE-22', '--reviewed']),
        ).rejects.toThrow('No eligible registration hold');
      }
      expect(await sql`SELECT 1 FROM platform_registration_reviews`).toHaveLength(0);
      const marker = 'deleted:' + sha256('wallet:reviewed');
      await sql`INSERT INTO platform_registration_reviews(account_id,provider,marker,case_ref,reviewed_at)
        VALUES (${other},'wallet',${marker},'CASE-23',now()-interval '720 hours')`;
      await expect(
        sql`UPDATE platform_registration_reviews SET case_ref=NULL,recorded_by=NULL`,
      ).rejects.toThrow();
      expect((await recoveryRetention(sql, account)).registrationReviews).toBe(0);
      const overview = ['overview', 'account', other];
      expect(await retentionCommand(sql, overview)).toMatchObject({
        applied: false,
        account: {
          restrictions: { releasedIdentities: 1 },
          recovery: { applied: false, registrationReviews: 1 },
        },
      });
      await expect(
        retentionCommand(sql, [...overview, '--apply', '--account-cleared']),
      ).rejects.toThrow('Usage');
      expect((await recoveryRetention(sql, other)).registrationReviews).toBe(1);
      expect(
        (await recoveryRetention(sql, other, { mode: 'apply', hold: false })).registrationReviews,
      ).toBe(1);
      expect(
        await sql`SELECT marker,case_ref,recorded_by FROM platform_registration_reviews`,
      ).toEqual([{ marker, case_ref: null, recorded_by: null }]);
      expect((await recoveryRetention(sql, other)).registrationReviews).toBe(0);
      const args = ['suppression-review', account];
      const report = {
        applied: false,
        retiredIdentities: 1,
        unexpectedIdentities: 1,
        disabledMethods: 1,
        providerSuspensions: 0,
        releasedIdentities: 0,
      };
      expect(await retentionCommand(sql, args)).toEqual(report);
      await expect(
        retentionCommand(sql, [...args, '--apply', '--account-cleared']),
      ).rejects.toThrow('Usage');
      await expect(retentionCommand(sql, ['suppression-review', randomUUID()])).rejects.toThrow(
        'Unknown account',
      );
      expect(await retentionCommand(sql, ['suppression-review', other])).toEqual({
        applied: false,
        retiredIdentities: 0,
        unexpectedIdentities: 0,
        disabledMethods: 0,
        providerSuspensions: 1,
        releasedIdentities: 1,
      });
      expect(await retentionCommand(sql, args)).toEqual(report);
      await sql`INSERT INTO platform_identities(account_id,provider,provider_id)
        VALUES (${other},'wallet','recent-unredacted-fixture')`;
      expect(await retentionCommand(sql, ['suppression-review', other])).toMatchObject({
        retiredIdentities: 0,
        unexpectedIdentities: 1,
      });
      const active = randomUUID();
      await sql`INSERT INTO platform_accounts(id,subject) VALUES (${active},'active')`;
      await sql`INSERT INTO platform_identities(account_id,provider,provider_id)
        VALUES (${active},'github','44')`;
      expect(await retentionCommand(sql, ['suppression-review', active])).toEqual({
        applied: false,
        retiredIdentities: 0,
        unexpectedIdentities: 0,
        disabledMethods: 0,
        providerSuspensions: 0,
        releasedIdentities: 0,
      });
    } finally {
      await sql.end();
      await admin.unsafe('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  });

  it('blocks a confirmed provider loss once, preserves other owners and allows alternate proof', async () => {
    const schema = 'loss_' + randomUUID().replaceAll('-', '');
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
      return (
        await post('verify', {
          challenge_id: c.challenge_id,
          signature: await wallet.signMessage({ message: c.message }),
        })
      ).json();
    }
    const github = async (token = '') => {
      const flow = (await post('github/start', { link: !!token }, token)).json();
      return post('github/verify', { state: flow.state, verifier: flow.verifier, code: 'fixture' });
    };
    const me = (token: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/platform/me',
        headers: { authorization: 'Bearer ' + token },
      });
    try {
      await admin`CREATE SCHEMA ${admin(schema)}`;
      await migrate(sql);
      let provider = 43;
      vi.stubGlobal('fetch', async (input: string) =>
        Response.json(input.endsWith('/user') ? { id: provider } : { access_token: 'fixture' }),
      );
      const other = (await github()).json();
      provider = 42;
      const initial = await login();
      const linked = (await github(initial.token)).json();
      const providerSession = (await github()).json();
      const pendingLogin = (await post('github/start', { link: false })).json();
      const pendingLink = (await post('github/start', { link: true }, linked.token)).json();
      const incident = randomUUID();
      const args = [initial.owner_id, '42', incident, '--provider-confirmed'];
      await expect(suspendGithubLogin(sql, args.slice(0, 3))).rejects.toThrow('confirmation');
      const [latest] =
        await sql`SELECT version, checksum FROM leash_migrations ORDER BY version DESC LIMIT 1`;
      await sql`UPDATE leash_migrations SET checksum='incompatible' WHERE version=${latest!.version}`;
      try {
        await expect(suspendGithubLogin(sql, args)).rejects.toThrow(
          'Incompatible migration ledger',
        );
        expect(await sql`SELECT 1 FROM platform_provider_suspensions`).toHaveLength(0);
      } finally {
        await sql`UPDATE leash_migrations SET checksum=${latest!.checksum} WHERE version=${latest!.version}`;
      }
      await expect(suspendGithubLogin(sql, [other.owner_id, ...args.slice(1)])).rejects.toThrow(
        'match',
      );
      expect((await me(providerSession.token)).statusCode).toBe(200);
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at,parent_session_id)
        SELECT 'delegated',${'org:' + randomUUID()},expires_at,id FROM platform_sessions WHERE token_hash=${sha256(linked.token)}`;
      const race = await Promise.all([
        suspendGithubLogin(sql, args),
        suspendGithubLogin(sql, args),
      ]);
      expect(race.map((r) => r.changed).sort()).toEqual([false, true]);
      expect(await sql`SELECT owner FROM platform_sessions`).toEqual([{ owner: other.owner }]);
      expect((await github()).statusCode).toBe(403);
      const recovered = await login();
      expect(recovered.owner_id).toBe(initial.owner_id);
      for (const { state, verifier } of [pendingLogin, pendingLink]) {
        const callback = await post('github/verify', { state, verifier, code: 'fixture' });
        expect(callback.statusCode).toBe(403);
      }
      expect((await github(recovered.token)).statusCode).toBe(403);
      expect(await suspendGithubLogin(sql, args)).toEqual({ changed: false });
      for (const [account, githubId, caseId] of [
        [initial.owner_id, '42', randomUUID()],
        [other.owner_id, '43', incident],
      ]) {
        await expect(
          suspendGithubLogin(sql, [account, githubId, caseId, '--provider-confirmed']),
        ).rejects.toThrow(/^Suspension case conflict$/);
      }
      expect(await sql`SELECT account_id,case_id FROM platform_provider_suspensions`).toEqual([
        { account_id: initial.owner_id, case_id: incident },
      ]);
      const profile = (await me(recovered.token)).json();
      expect(profile.disabled_methods).toMatchObject([{ lost: 'github' }]);
      expect(JSON.stringify(profile)).not.toContain(incident);
      expect(
        (
          await post(
            'recovery',
            { expected_account: initial.owner_id, lost: 'github' },
            recovered.token,
          )
        ).statusCode,
      ).toBe(403);
      expect((await me(other.token)).statusCode).toBe(200);
      // With GitHub suspended, the other account's passkey is its last
      // enrolled method. Simulate a fresh passkey session after suspension.
      await sql`INSERT INTO platform_passkeys(credential_id,account_id,public_key,counter)
        VALUES ('last-key',${other.owner_id},'fixture',0)`;
      await suspendGithubLogin(sql, [other.owner_id, '43', randomUUID(), '--provider-confirmed']);
      const token = 'p'.repeat(43);
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at,login_method,login_passkey)
        VALUES (${sha256(token)},${other.owner},now()+interval '1 hour','passkey','last-key')`;
      expect((await post('passkeys/remove', { credential_id: 'last-key' }, token)).statusCode).toBe(
        409,
      );
      expect(
        await sql`SELECT 1 FROM platform_passkeys WHERE credential_id='last-key'`,
      ).toHaveLength(1);
      await expect(sql`DELETE FROM platform_provider_suspensions`).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
      await app.close();
      await sql.end();
      await admin`DROP SCHEMA IF EXISTS ${admin(schema)} CASCADE`;
      await admin.end();
    }
  });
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
      expect(await recoveryRetention(sql, account)).toEqual({
        applied: false,
        claims: 2,
        proofs: 1,
        registrationReviews: 0,
      });
      await expect(
        sql`UPDATE platform_recovery_events SET proof=NULL WHERE outcome='disabled'`,
      ).rejects.toThrow();
      await sql.begin(async (tx) => {
        await tx`SELECT id FROM platform_recovery_events WHERE id=${first} FOR UPDATE`;
        expect((await apply()).claims).toBe(1);
        expect((await apply()).claims).toBe(0);
      });
      expect((await apply()).claims).toBe(1);
      expect((await recoveryRetention(sql, other.owner_id)).claims).toBe(1);
      expect((await apply()).proofs).toBe(0);
      expect(
        await sql`SELECT lost,proof FROM platform_recovery_events
        WHERE account_id=${account} AND outcome='disabled' ORDER BY lost`,
      ).toEqual([
        { lost: 'github', proof: null },
        { lost: 'wallet', proof: 'github' },
      ]);
      expect((await github()).statusCode).toBe(403);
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
