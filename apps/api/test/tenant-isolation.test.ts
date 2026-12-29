import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectDatabase,
  createOrganization,
  migrate,
  sha256,
  type Database,
} from '../src/database.js';

const url = process.env.TEST_DATABASE_URL;
const local = url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
const secret = () => randomBytes(32).toString('base64url');

it.skipIf(!local)(
  'isolates concurrent workspace, personal and integration requests using the restricted runtime',
  async () => {
    const suffix = randomUUID().replaceAll('-', ''),
      schema = 'test_' + suffix,
      role = 'tenant_' + suffix;
    const db = connectDatabase(url!, schema);
    let runtime: Database | undefined, app: ReturnType<typeof buildApp> | undefined;
    try {
      await db`CREATE SCHEMA ${db(schema)}`;
      await migrate(db);
      // Exercise every pooled connection as a real login without administrator privileges.
      const password = randomBytes(32).toString('hex');
      await db.unsafe('CREATE ROLE ' + role + " LOGIN PASSWORD '" + password + "'");
      const bootstrap = readFileSync(new URL('../local-bootstrap.mjs', import.meta.url), 'utf8');
      for (const grant of bootstrap.match(/GRANT [^;\n\x60]*? TO onleash_runtime(?=\x60)/g) ?? []) {
        await db.unsafe(
          grant
            .replaceAll('public.', schema + '.')
            .replace('SCHEMA public', 'SCHEMA ' + schema)
            .replace('onleash_runtime', role),
        );
      }
      const endpoint = new URL(url!);
      endpoint.username = role;
      endpoint.password = password;
      runtime = connectDatabase(endpoint.href, schema);
      const sql = runtime;
      expect(await sql`SELECT current_user AS name`).toEqual([{ name: role }]);
      app = buildApp({
        sql,
        publicUrl: 'https://example.org',
        setupSecret: secret(),
        signingKey: generateKeyPairSync('ed25519')
          .privateKey.export({ type: 'pkcs8', format: 'pem' })
          .toString(),
      });
      const api = app;
      async function call(token: string, path: string, status: number, payload?: object) {
        const response = await api.inject({
          method: payload ? 'POST' : 'GET',
          url: '/v1/' + path,
          headers: { authorization: 'Bearer ' + token, 'idempotency-key': 'same-request-001' },
          ...(payload ? { payload } : {}),
        });
        expect(response.statusCode, path).toBe(status);
        return response.json();
      }
      async function personal() {
        const subject = randomUUID(),
          token = secret();
        const [account] = await db<
          { id: string }[]
        >`INSERT INTO platform_accounts(subject) VALUES (${subject}) RETURNING id`;
        await db`INSERT INTO platform_sessions(token_hash,owner,expires_at) VALUES (${sha256(token)},${subject},now()+interval '1 hour')`;
        return { subject, token, accountId: account!.id };
      }
      const shared = await personal(),
        outsider = await personal();
      async function fixture(name: string) {
        const { organization_id: org, api_key: key } = await createOrganization(db, name);
        const person = await personal();
        await db`INSERT INTO platform_memberships(organization_id,subject,role) VALUES (${org},${shared.subject},'admin'),(${org},${person.subject},'owner')`;
        const session = (
          await call(shared.token, 'platform/organizations/' + org + '/session', 200, {})
        ).token;
        const agent = randomUUID(),
          event = randomUUID(),
          connection = randomUUID(),
          decision = randomUUID(),
          job = randomUUID(),
          action = randomUUID(),
          access = secret();
        await sql`INSERT INTO platform_agents(id,owner,name,description,endpoint,public_key,managed) VALUES (${agent},${person.subject},${name},'','',${agent},true)`;
        await sql`INSERT INTO platform_events(id,organization_id,input,expires_at) VALUES (${event},${org},${sql.json({ name, roles: [] })},now()+interval '1 hour')`;
        await sql`INSERT INTO platform_connections(id,agent_id,event_id,role,permissions,resource,max_calls,expires_at) VALUES (${connection},${agent},${event},'reader','["research:run"]','github:example/demo',10,now()+interval '1 hour')`;
        await sql`INSERT INTO platform_tokens(token_hash,connection_id,expires_at) VALUES (${sha256(access)},${connection},now()+interval '1 hour')`;
        await sql`INSERT INTO platform_decisions(id,connection_id,idempotency_key,input_hash,action,resource,allowed,reason) VALUES (${decision},${connection},'same','fixture','research:run','demo',true,'allowed')`;
        await sql`INSERT INTO platform_jobs(id,organization_id,agent_id,connection_id,decision_id,token_hash,idempotency_key,repo,state,expires_at) VALUES (${job},${org},${agent},${connection},${decision},${sha256(access)},'same','example/demo','queued',now()+interval '1 hour')`;
        await sql`INSERT INTO platform_actions(id,organization_id,agent_id,connection_id,token_hash,installation,idempotency_key,action,repo,digest,state,expires_at,policy_version)
 VALUES (${action},${org},${agent},${connection},${sha256(access)},'fixture','same','github:repo','example/demo','fixture','verified',now()+interval '1 hour',1)`;
        await sql`INSERT INTO platform_action_receipts(action_id,receipt) VALUES (${action},${sql.json({ name })})`;
        const request = (
          await call(key, 'agent-requests', 201, {
            reference: name,
            action: 'provision',
            checks: ['operator_consent', 'runtime'],
            resource_scope: { repo: 'example/demo', permissions: ['contents:read'] },
            deadline: new Date(Date.now() + 86400000).toISOString(),
          })
        ).request_id;
        return {
          org,
          key,
          session,
          person,
          agent,
          event,
          connection,
          decision,
          job,
          action,
          access,
          request,
          name,
        };
      }
      const [a, b] = await Promise.all([fixture('Alpha'), fixture('Bravo')]);
      expect(a.request).not.toBe(b.request);
      async function verify(x: typeof a, y: typeof a) {
        const from = new Date(Date.now() - 60000).toISOString(),
          to = new Date(Date.now() + 60000).toISOString();
        const exportPath = 'platform/agents/' + x.agent + '/export?from=' + from + '&to=' + to;
        const [events, jobs, activity, receipt, download, foreignPage, connections, detail] =
          await Promise.all([
            call(x.session, 'platform/events', 200),
            call(x.session, 'platform/jobs', 200),
            call(x.session, 'platform/organization/activity', 200),
            call(x.person.token, 'platform/receipts/' + x.action, 200),
            call(x.person.token, exportPath, 200),
            call(x.session, 'platform/jobs?cursor=' + y.job, 200),
            call(x.session, 'platform/organization/connections', 200),
            call(x.key, 'platform/actions/' + x.action, 200),
            call(x.session, 'agent-requests/' + x.request, 200),
            call(x.session, 'agent-requests/' + y.request, 404),
            call(x.key, 'platform/jobs/' + y.job, 404),
            call(x.session, 'platform/actions/' + y.action, 404),
            call(x.person.token, 'platform/receipts/' + y.action, 404),
            call(shared.token, 'platform/receipts/' + x.action, 404),
            call(shared.token, exportPath, 404),
            call(outsider.token, exportPath, 404),
            call(x.person.token, exportPath + '&cursor=' + y.decision, 400),
            call(
              x.session,
              'platform/organization/connections/' + y.connection + '/revoke',
              404,
              {},
            ),
            call(x.session, 'platform/events/' + y.event + '/close', 404, {}),
            call(outsider.token, 'platform/organizations/' + x.org + '/session', 404, {}),
            call(x.person.token, 'platform/organizations/' + y.org + '/team', 404),
            call(x.key, 'platform/jobs/' + x.job + '/result', 403, {
              connection_id: x.connection,
              access_token: y.access,
            }),
            call(x.key, 'platform/jobs/' + x.job + '/result', 200, {
              connection_id: x.connection,
              access_token: x.access,
            }),
          ]);
        expect(events.items).toMatchObject([{ id: x.event }]);
        expect(jobs.items).toMatchObject([{ id: x.job }]);
        expect(activity.items).toMatchObject([{ id: x.decision }]);
        expect(receipt.receipt).toEqual({ name: x.name });
        expect(detail.receipt).toEqual({ name: x.name });
        expect(download.items).toMatchObject([{ id: x.decision }]);
        expect(foreignPage.items).toEqual([]);
        expect(connections.items).toMatchObject([{ id: x.connection }]);
      }
      await Promise.all([
        verify(a, b),
        verify(b, a),
        expect(
          sql`UPDATE platform_action_receipts SET receipt='{}' WHERE action_id=${a.action}`,
        ).rejects.toMatchObject({ code: '42501' }),
        expect(sql`DELETE FROM platform_decisions WHERE id=${b.decision}`).rejects.toMatchObject({
          code: '42501',
        }),
      ]);
      for (const table of [
        'platform_decisions',
        'platform_action_receipts',
        'platform_action_transitions',
        'platform_team_history',
        'platform_agent_audit',
      ]) {
        await expect(sql.unsafe('DELETE FROM ' + table + ' WHERE false')).rejects.toMatchObject({
          code: '42501',
        });
      }
      await expect(
        sql`UPDATE platform_agents SET owner=${b.person.subject} WHERE id=${a.agent}`,
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        sql`UPDATE platform_events SET organization_id=${b.org} WHERE id=${a.event}`,
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        sql`UPDATE agent_requests SET organization_id=${b.org} WHERE id=${a.request}`,
      ).rejects.toMatchObject({ code: '23514' });
      await expect(sql`INSERT INTO consent_records(request_id,organization_id,operator,statement_sha256,signature,verified_at,expires_at)
        VALUES (${a.request},${b.org},${'0x' + 'a'.repeat(40)},${'0'.repeat(64)},'fixture',now(),now()+interval '1 hour')`).rejects.toMatchObject(
        { code: '23503' },
      );
      await expect(sql`INSERT INTO platform_actions(id,organization_id,agent_id,connection_id,token_hash,installation,idempotency_key,action,repo,digest,state,expires_at,policy_version)
        SELECT gen_random_uuid(),organization_id,${b.agent},connection_id,token_hash,installation,'wrong-agent',action,repo,digest,state,expires_at,policy_version FROM platform_actions WHERE id=${a.action}`).rejects.toMatchObject(
        { code: '23503' },
      );
      await expect(
        sql`UPDATE platform_connections SET event_id=${b.event} WHERE id=${a.connection}`,
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        sql`UPDATE platform_jobs SET organization_id=${b.org} WHERE id=${a.job}`,
      ).rejects.toMatchObject({ code: '23514' });
      await expect(sql`INSERT INTO platform_actions(id,organization_id,agent_id,connection_id,token_hash,installation,idempotency_key,action,repo,digest,state,expires_at,policy_version)
 SELECT gen_random_uuid(),${b.org},agent_id,connection_id,token_hash,installation,'other',action,repo,digest,state,expires_at,policy_version FROM platform_actions WHERE id=${a.action}`).rejects.toMatchObject(
        { code: '23514' },
      );
      const run = randomUUID();
      await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash) VALUES (${run},${a.request},'[]','fixture','fixture')`;
      await expect(
        sql`UPDATE agent_requests SET latest_run_id=${run} WHERE id=${b.request}`,
      ).rejects.toMatchObject({ code: '23503' });
      await expect(
        sql`INSERT INTO outbox(id,request_id,run_id,url,envelope) VALUES (gen_random_uuid(),${b.request},${run},'https://example.org','{}')`,
      ).rejects.toMatchObject({ code: '23503' });
      expect(
        await sql`SELECT id FROM platform_connections WHERE revoked_at IS NOT NULL`,
      ).toHaveLength(0);

      // Both delegated sessions belong to the same person. Removing one membership
      // must invalidate only that workspace's session for both reads and writes.
      await call(a.person.token, 'platform/organizations/' + a.org + '/team', 200, {
        action: 'remove',
        account: shared.accountId,
      });
      const [remaining, independent] = await Promise.all([
        call(b.session, 'platform/events', 200),
        call(a.key, 'platform/actions/' + a.action, 200),
        call(a.session, 'platform/events', 401),
        call(a.session, 'platform/organization/connections/' + a.connection + '/revoke', 401, {}),
        call(shared.token, 'platform/organizations/' + a.org + '/session', 404, {}),
        call(b.session, 'platform/organization/connections/' + a.connection + '/revoke', 404, {}),
      ]);
      expect(remaining.items).toMatchObject([{ id: b.event }]);
      expect(independent.receipt).toEqual({ name: a.name });
      expect(
        await sql`SELECT id FROM platform_connections WHERE revoked_at IS NOT NULL`,
      ).toHaveLength(0);
      await call(
        b.session,
        'platform/organization/connections/' + b.connection + '/revoke',
        200,
        {},
      );
      expect(await sql`SELECT id FROM platform_connections WHERE revoked_at IS NOT NULL`).toEqual([
        { id: b.connection },
      ]);
    } finally {
      await app?.close();
      await runtime?.end();
      await db`DROP SCHEMA IF EXISTS ${db(schema)} CASCADE`;
      await db`DROP ROLE IF EXISTS ${db(role)}`;
      await db.end();
    }
  },
  30000,
);
