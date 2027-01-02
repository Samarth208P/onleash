import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { buildApp } from '../src/app.js';
import { releaseRegistration } from '../src/registration-review.js';
import {
  bundledMigrations,
  connectDatabase,
  createOrganization,
  pruneExpired,
  sha256,
} from '../src/database.js';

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
    let remoteAddress = '127.0.0.1';
    const post = (path: string, payload: object, token = '') =>
      app.inject({
        remoteAddress,
        method: 'POST',
        url: '/v1/platform/auth/' + path,
        payload,
        headers: {
          authorization: 'Bearer ' + token,
          'user-agent': 'Mozilla/5.0 (Android; secret-device)',
        },
      });
    const get = (path: string, token: string) =>
      app.inject({
        remoteAddress,
        method: 'GET',
        url: '/v1/platform/' + path,
        headers: { authorization: 'Bearer ' + token },
      });
    try {
      expect((await get('capabilities', '')).json().github_login).toBe(true);
      const migrations = bundledMigrations();
      for (const m of migrations.slice(0, 4)) await sql.unsafe(m.migration);
      const org = await createOrganization(sql, 'Owner test');
      const wallet = privateKeyToAccount(generatePrivateKey());
      await sql`INSERT INTO platform_organization_owners(owner,organization_id) VALUES (${wallet.address.toLowerCase()},${org.organization_id})`;
      await createOrganization(sql, 'Service only');
      await sql`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES ('legacy',${'org:' + org.organization_id},now()+interval '1 hour')`;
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
      await sql`CREATE TABLE leash_migrations (version integer PRIMARY KEY, checksum text NOT NULL)`;
      for (const m of migrations)
        await sql`INSERT INTO leash_migrations VALUES (${m.version},${m.checksum})`;
      expect(await sql`SELECT organization_id,subject,role FROM platform_memberships`).toEqual([
        {
          organization_id: org.organization_id,
          subject: wallet.address.toLowerCase(),
          role: 'owner',
        },
      ]);
      expect(await sql`SELECT id FROM platform_sessions WHERE token_hash='legacy'`).toHaveLength(0);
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
      const snapshot = async (token: string) =>
        Promise.all(
          ['agents', 'owner/connections', 'owner/activity', 'organizations'].map(
            async (resource) => {
              const response = await get(resource, token);
              expect(response.statusCode).toBe(200);
              return response.json().items;
            },
          ),
        );
      const beforeLink = await snapshot(login.token);
      expect(beforeLink[1]).toHaveLength(2);
      expect(beforeLink[2]).toHaveLength(2);
      expect(beforeLink[3]).toHaveLength(1);
      const linked = await github(login.token);
      expect(linked.owner_id).toBe(login.owner_id);
      expect((await get('me', login.token)).statusCode).toBe(401);
      const recovered = await github();
      expect(recovered.owner_id).toBe(login.owner_id);
      expect(await snapshot(recovered.token)).toEqual(beforeLink);
      expect((await get('me', recovered.token)).json().identities).toEqual(
        expect.arrayContaining([
          { provider: 'github', provider_id: '42' },
          { provider: 'wallet', provider_id: wallet.address.toLowerCase() },
        ]),
      );
      expect((await get('agents', recovered.token)).json().items[0].id).toBe(agent);
      for (const resource of ['owner/connections', 'owner/activity', 'auth/sessions'])
        expect((await get(resource, recovered.token)).json().items).toHaveLength(2);
      id = 43;
      const stranger = await github();
      const profile = (token: string, expected_account = login.owner_id) =>
        post('profile-export', { expected_account }, token);
      expect((await profile(stranger.token)).statusCode).toBe(403);
      expect((await profile(login.token)).statusCode).toBe(401);
      const snapshotDownload = await profile(recovered.token);
      expect(snapshotDownload.statusCode, snapshotDownload.body).toBe(200);
      expect(snapshotDownload.headers['cache-control']).toContain('no-store');
      expect(snapshotDownload.json()).toMatchObject({
        version: 1,
        account_id: login.owner_id,
        agents: [{ id: agent, name: 'Research' }],
        workspaces: [{ organization_id: org.organization_id, role: 'owner' }],
        identities: [
          { provider: 'github', provider_id: '42' },
          { provider: 'wallet', provider_id: wallet.address.toLowerCase() },
        ],
      });
      for (const privateValue of [
        recovered.token,
        sha256(recovered.token),
        org.api_key,
        'test-key',
        'secret-device',
        'https://example.org',
      ])
        expect(snapshotDownload.body).not.toContain(privateValue);
      expect((await profile(stranger.token, stranger.owner_id)).json()).toMatchObject({
        agents: [],
        workspaces: [],
      });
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
      const dashboard = async (token: string) => {
        const response = await app.inject({
          method: 'POST',
          url: '/v1/platform/organizations/' + org.organization_id + '/session',
          headers: { authorization: 'Bearer ' + token },
          payload: {},
        });
        expect(response.statusCode, response.body).toBe(200);
        return response.json().token as string;
      };
      const delegated = await dashboard(linked.token);
      const retained = await dashboard(recovered.token);
      const list = await get('auth/sessions', recovered.token);
      expect(list.body).not.toContain('secret-device');
      expect(list.body).not.toContain('token_hash');
      expect(list.json().items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ current_session: true, device_label: 'Android' }),
          expect.objectContaining({ current_session: false, device_label: 'Android' }),
        ]),
      );
      const target = list
        .json()
        .items.find((entry: { current_session: boolean }) => !entry.current_session);
      await post('sessions/revoke', { id: target.id }, stranger.token);
      expect((await get('me', linked.token)).statusCode).toBe(200);
      await post('sessions/revoke', { id: target.id }, recovered.token);
      expect((await get('me', linked.token)).statusCode).toBe(401);
      expect((await get('events', delegated)).statusCode).toBe(401);
      expect((await get('events', retained)).statusCode).toBe(200);
      id = 42;
      const previous = await github();
      await post('sessions/revoke', {}, recovered.token);
      expect((await get('me', previous.token)).statusCode).toBe(401);
      const extra = await github();
      const another = await dashboard(extra.token);
      expect((await post('sessions/revoke-all', {}, recovered.token)).statusCode).toBe(200);
      for (const token of [recovered.token, extra.token])
        expect((await get('me', token)).statusCode).toBe(401);
      for (const token of [retained, another])
        expect((await get('events', token)).statusCode).toBe(401);

      expect((await get('me', linked.token)).statusCode).toBe(401);
      expect((await get('me', stranger.token)).statusCode).toBe(200);
      const unrelated = (await post('github/start', { link: true }, stranger.token)).json();
      await sql`UPDATE platform_sessions SET created_at=now()-interval '6 minutes' WHERE token_hash=${sha256(stranger.token)}`;
      expect((await profile(stranger.token, stranger.owner_id)).statusCode).toBe(403);
      expect(
        (await post('challenge', { address: wallet.address, link: true }, stranger.token))
          .statusCode,
      ).toBe(403);

      const signIn = async (account: typeof wallet) => {
        const challenge = (await post('challenge', { address: account.address })).json();
        return post('verify', {
          challenge_id: challenge.challenge_id,
          signature: await account.signMessage({ message: challenge.message }),
        });
      };
      vi.stubEnv('ONLEASH_REGISTRATION_OPEN', 'false');
      expect((await signIn(wallet)).json().owner_id).toBe(login.owner_id);
      expect((await signIn(privateKeyToAccount(generatePrivateKey()))).statusCode).toBe(503);
      vi.stubEnv('ONLEASH_REGISTRATION_OPEN', 'true');
      vi.stubEnv('ONLEASH_CAPACITY_PERCENT', '90');
      expect((await signIn(wallet)).json().owner_id).toBe(login.owner_id);
      expect((await signIn(privateKeyToAccount(generatePrivateKey()))).statusCode).toBe(503);
      vi.unstubAllEnvs();
      const remove = (token: string, expected_account = login.owner_id) =>
        post('delete-account', { expected_account, confirm: true }, token);
      const current = (await signIn(wallet)).json();
      const delegatedAgain = await dashboard(current.token);
      expect((await remove(stranger.token, stranger.owner_id)).statusCode).toBe(403);
      expect((await remove(current.token, stranger.owner_id)).statusCode).toBe(403);
      expect(
        (
          await post(
            'delete-account',
            { expected_account: login.owner_id, confirm: false },
            current.token,
          )
        ).statusCode,
      ).toBe(400);
      expect((await remove(current.token)).statusCode).toBe(409);
      expect((await get('events', delegatedAgain)).statusCode).toBe(200);
      await sql`INSERT INTO platform_memberships(organization_id,subject,role)
        VALUES (${org.organization_id},${stranger.owner},'owner')`;
      await sql`INSERT INTO platform_passkeys(credential_id,account_id,public_key,counter)
        VALUES ('test-passkey',${login.owner_id},'key',0)`;
      await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at)
        SELECT id::text,id,now()+interval '1 hour' FROM platform_connections`;
      const sessionId = randomUUID();
      await sql`INSERT INTO platform_connect_sessions(id,event_id,role,redirect_uri,state,code_challenge,expires_at,consumed_at)
        SELECT ${sessionId},event_id,role,'https://example.org/return','state','proof',now()+interval '1 hour',now()
        FROM platform_connections WHERE agent_id=${agent} ORDER BY id LIMIT 1`;
      await sql`INSERT INTO platform_codes(code_hash,session_id,connection_id,expires_at)
        SELECT 'pending-code',s.id,c.id,now()+interval '5 minutes' FROM platform_connect_sessions s
        JOIN platform_connections c ON c.event_id=s.event_id WHERE s.id=${sessionId} AND c.agent_id=${agent}`;
      expect(await sql`SELECT 1 FROM platform_codes WHERE consumed_at IS NULL`).toHaveLength(1);
      await sql`INSERT INTO platform_jobs(id,organization_id,connection_id,agent_id,decision_id,
        token_hash,idempotency_key,repo,state,lease_token,lease_until,expires_at)
        SELECT gen_random_uuid(),e.organization_id,c.id,c.agent_id,d.id,c.id::text,'request','demo/repo',
          'running',gen_random_uuid(),now()+interval '1 minute',now()+interval '1 hour'
        FROM platform_decisions d JOIN platform_connections c ON c.id=d.connection_id
        JOIN platform_events e ON e.id=c.event_id WHERE c.agent_id=${agent}`;
      await sql.begin(async (tx) => {
        await tx`SELECT id FROM platform_jobs WHERE agent_id=${agent} LIMIT 1 FOR UPDATE`;
        expect((await remove(current.token)).statusCode).toBe(409);
      });
      expect((await get('me', current.token)).statusCode).toBe(200);
      expect(await sql`SELECT id FROM platform_jobs WHERE state='running'`).toHaveLength(2);
      expect(
        await sql`SELECT id FROM platform_agent_keys WHERE public_key='test-key' AND retired_at IS NULL`,
      ).toHaveLength(1);
      const otherSession = (await signIn(wallet)).json();
      const pending = (await post('challenge', { address: wallet.address })).json();
      const signedBeforeClosure = {
        challenge_id: pending.challenge_id,
        signature: await wallet.signMessage({ message: pending.message }),
      };
      const enrollmentPending = (await post('passkeys/enroll/start', {}, current.token)).json();
      const linkPending = (await post('github/start', { link: true }, current.token)).json();
      const walletLink = (
        await post(
          'challenge',
          {
            address: privateKeyToAccount(generatePrivateKey()).address,
            link: true,
          },
          current.token,
        )
      ).json();
      const registration = (
        await app.inject({
          method: 'POST',
          url: '/v1/platform/agents/challenge',
          headers: { authorization: 'Bearer ' + current.token },
          payload: {
            name: 'Pending',
            description: 'Awaiting registration',
            endpoint: 'https://example.org',
            public_key: generateKeyPairSync('ed25519')
              .publicKey.export({ type: 'spki', format: 'pem' })
              .toString(),
          },
        })
      ).json();
      const disposable = [
        registration.challenge_id,
        pending.challenge_id,
        enrollmentPending.id,
        linkPending.state,
        walletLink.challenge_id,
      ];
      expect(
        await sql`SELECT id FROM platform_challenges WHERE id IN ${sql(disposable)}`,
      ).toHaveLength(disposable.length);
      const locked = (await post('challenge', { address: wallet.address })).json();
      const { attempts: results } = await sql.begin(async (tx) => {
        await tx`SELECT id FROM platform_challenges WHERE id=${locked.challenge_id} FOR UPDATE`;
        return {
          attempts: await Promise.all([remove(current.token), remove(otherSession.token)]),
        };
      });
      const removed = results.find((r) => r.statusCode === 200)!;
      expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
      expect((await get('me', otherSession.token)).statusCode).toBe(401);
      expect(removed.statusCode, removed.body).toBe(200);
      expect((await get('me', current.token)).statusCode).toBe(401);
      expect((await get('events', delegatedAgain)).statusCode).toBe(401);
      expect((await get('me', stranger.token)).statusCode).toBe(200);
      expect(await sql`SELECT subject FROM platform_memberships`).toEqual([
        { subject: stranger.owner },
      ]);
      expect(await sql`SELECT id FROM platform_agents WHERE disabled_at IS NULL`).toEqual([]);
      expect(
        await sql`SELECT id FROM platform_agent_keys WHERE public_key='test-key' AND retired_at IS NOT NULL`,
      ).toHaveLength(1);
      expect(
        await sql`SELECT id FROM platform_jobs WHERE state='cancelled' AND error='owner_cancelled'
        AND lease_token IS NULL AND lease_until IS NULL AND finished_at IS NOT NULL`,
      ).toHaveLength(2);
      expect(await sql`SELECT id FROM platform_connections WHERE revoked_at IS NULL`).toEqual([]);
      expect(await sql`SELECT 1 FROM platform_tokens`).toEqual([]);
      expect(await sql`SELECT 1 FROM platform_codes`).toEqual([]);
      expect(
        await sql`SELECT id FROM platform_connect_sessions WHERE id=${sessionId} AND consumed_at IS NOT NULL`,
      ).toHaveLength(1);
      expect(await sql`SELECT 1 FROM platform_passkeys`).toEqual([]);
      expect(await sql`SELECT 1 FROM platform_decisions`).toHaveLength(2);
      expect(
        await sql`SELECT id FROM platform_challenges WHERE id IN ${sql(disposable)}`,
      ).toHaveLength(0);
      expect(
        await sql`SELECT id FROM platform_challenges WHERE id=${unrelated.state}`,
      ).toHaveLength(1);
      expect((await post('verify', signedBeforeClosure)).statusCode).toBe(403);
      expect(
        await sql`SELECT id FROM platform_challenges WHERE id=${locked.challenge_id}`,
      ).toHaveLength(1);
      expect(
        (
          await post('verify', {
            challenge_id: locked.challenge_id,
            signature: await wallet.signMessage({ message: locked.message }),
          })
        ).statusCode,
      ).toBe(403);
      await sql`UPDATE platform_challenges SET expires_at=now()-interval '2 hours' WHERE id=${locked.challenge_id}`;
      await pruneExpired(sql);
      expect(
        await sql`SELECT id FROM platform_challenges WHERE id=${locked.challenge_id}`,
      ).toHaveLength(0);
      const markers =
        await sql`SELECT provider,provider_id FROM platform_identities WHERE account_id=${login.owner_id} ORDER BY provider`;
      expect(markers).toEqual([
        { provider: 'github', provider_id: 'deleted:' + sha256('github:42') },
        {
          provider: 'wallet',
          provider_id: 'deleted:' + sha256('wallet:' + wallet.address.toLowerCase()),
        },
      ]);
      expect((await signIn(wallet)).statusCode).toBe(403);
      expect((await github()).error.code).toBe('denied');
      // A new client signs in after the operator review.
      remoteAddress = '127.0.0.2';
      const pendingGithub = (await post('github/start', { link: false })).json();
      const review = [login.owner_id, 'github', 'CASE-12', '--reviewed'];
      await expect(releaseRegistration(sql, review.slice(0, 3))).rejects.toThrow('review');
      await expect(
        releaseRegistration(sql, [stranger.owner_id, ...review.slice(1)]),
      ).rejects.toThrow('eligible');
      const approvals = await Promise.allSettled([
        releaseRegistration(sql, review),
        releaseRegistration(sql, review),
      ]);
      expect(approvals.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(
        await sql`SELECT account_id,provider,case_ref,recorded_by=session_user AS attributed
        FROM platform_registration_reviews`,
      ).toEqual([
        { account_id: login.owner_id, provider: 'github', case_ref: 'CASE-12', attributed: true },
      ]);
      await expect(sql`DELETE FROM platform_registration_reviews`).rejects.toThrow();
      expect(
        (
          await post('github/verify', {
            state: pendingGithub.state,
            verifier: pendingGithub.verifier,
            code: 'abc',
          })
        ).statusCode,
      ).toBe(403);
      expect((await signIn(wallet)).statusCode).toBe(403);
      const unrelatedOwner = (await signIn(privateKeyToAccount(generatePrivateKey()))).json();
      expect(unrelatedOwner.token).toBeTruthy();
      expect((await github(unrelatedOwner.token)).error.code).toBe('denied');
      const fresh = await github();
      expect(fresh.owner_id).toBeTruthy();
      expect(fresh.owner_id).not.toBe(login.owner_id);
      expect(await snapshot(fresh.token)).toEqual([[], [], [], []]);
      expect((await github()).owner_id).toBe(fresh.owner_id);
      const walletReview = [login.owner_id, 'wallet', 'CASE-13', '--reviewed'];
      await expect(
        releaseRegistration(sql, [login.owner_id, 'wallet', 'CASE-12', '--reviewed']),
      ).rejects.toThrow('conflict');
      expect((await signIn(wallet)).statusCode).toBe(403);
      const stale = (await post('challenge', { address: wallet.address })).json();
      await releaseRegistration(sql, walletReview);
      expect(
        (
          await post('verify', {
            challenge_id: stale.challenge_id,
            signature: await wallet.signMessage({ message: stale.message }),
          })
        ).statusCode,
      ).toBe(403);
      const renewed = (await signIn(wallet)).json();
      expect(renewed.owner_id).toBeTruthy();
      expect(renewed.owner_id).not.toBe(login.owner_id);
      expect(renewed.owner).not.toBe(current.owner);
      expect(await snapshot(renewed.token)).toEqual([[], [], [], []]);
      expect((await remove(renewed.token, renewed.owner_id)).statusCode).toBe(200);
      await expect(releaseRegistration(sql, walletReview)).rejects.toThrow('eligible');
      expect((await signIn(wallet)).statusCode).toBe(403);
      await expect(sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key)
        VALUES (gen_random_uuid(),${current.owner},'Late','','','new-key')`).rejects.toThrow(
        'Account unavailable',
      );
      await expect(sql`INSERT INTO platform_memberships(organization_id,subject,role)
        VALUES (${org.organization_id},${current.owner},'member')`).rejects.toThrow(
        'Account unavailable',
      );
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await app.close();
      await sql.end();
      await admin.unsafe('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  }, 30000);
});
