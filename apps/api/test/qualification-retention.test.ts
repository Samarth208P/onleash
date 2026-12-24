import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectDatabase,
  createOrganization,
  migrate,
  requestView,
  sha256,
  type RequestRow,
  type Database,
} from '../src/database.js';
import { qualificationRetention } from '../src/qualification-retention.js';
import { checkHistoryRetention } from '../src/check-history-retention.js';
import { retentionCommand } from '../src/retention-command.js';
import { checkOutcomeSchema } from '@leash/shared';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Qualification step retention', () => {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  let admin: Database, sql: Database, organization: string, other: string;

  beforeAll(async () => {
    admin = connectDatabase(url!);
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = connectDatabase(url!, schema);
    await migrate(sql);
    organization = (await createOrganization(sql, 'Retention')).organization_id;
    other = (await createOrganization(sql, 'Other')).organization_id;
  });
  afterAll(async () => {
    await sql?.end();
    if (admin) {
      await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });

  it('expires abandoned input in its workspace after 14 days without reviving a request', async () => {
    const workspace = (await createOrganization(sql, 'Abandoned')).organization_id;
    const create = async (org: string, age: number, state = 'participant_action_required') => {
      const id = randomUUID();
      await sql`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
        VALUES (${id},${org},'{"reference":"private"}',${state},${id},'hash',${id},now()-interval '400 hours',now()-${age}*interval '1 hour')`;
      return id;
    };
    const target = await create(workspace, 336);
    const protectedIds = [
      await create(other, 400),
      await create(workspace, 335),
      await create(workspace, 400, 'provisioning'),
    ];
    const args = ['request-content', workspace];
    const apply = () => retentionCommand(sql, [...args, '--apply', '--workspace-cleared']);
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, requests: 1 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM agent_requests WHERE id=${target} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, requests: 0 });
    });
    expect(await apply()).toEqual({ applied: true, requests: 1 });
    expect(await apply()).toEqual({ applied: true, requests: 0 });
    expect(
      await sql`SELECT input,input_hash,idempotency_key,key_digest FROM agent_requests WHERE id=${target}`,
    ).toEqual([
      {
        input: null,
        input_hash: 'hash',
        idempotency_key: null,
        key_digest: sha256(workspace + ':' + target),
      },
    ]);
    await expect(
      sql`UPDATE agent_requests SET key_digest='changed' WHERE id=${target}`,
    ).rejects.toThrow();
    expect(
      await sql`SELECT id FROM agent_requests WHERE id IN ${sql(protectedIds)} AND input IS NOT NULL`,
    ).toHaveLength(3);
    await expect(sql`UPDATE agent_requests SET input='{}' WHERE id=${target}`).rejects.toThrow();
  });

  it('clears refresh keys only after scoped request expiry and hold review', async () => {
    const workspace = (await createOrganization(sql, 'Refresh keys')).organization_id;
    const create = async (org: string, key: string, expired = true) => {
      const request = randomUUID(),
        run = randomUUID();
      await sql`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
        VALUES (${request},${org},'{}','completed',${request},'hash',${request},now()-interval '40 days',now()-interval '40 days')`;
      await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state,completed_at)
        VALUES (${run},${request},'[]',${key},'input','completed',now()-interval '40 days')`;
      if (expired) await sql`UPDATE agent_requests SET input=NULL WHERE id=${request}`;
      return run;
    };
    const target = await create(workspace, 'refresh:legacy-key');
    const digest = await create(workspace, 'refresh-digest:' + sha256('new'));
    const protectedRuns = [
      await create(other, 'refresh:foreign-key'),
      await create(workspace, 'refresh:live-key', false),
      await create(workspace, 'initial'),
    ];
    const args = ['refresh-keys', workspace];
    const apply = () => retentionCommand(sql, [...args, '--apply', '--workspace-cleared']);
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, runs: 2 });
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow();
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM check_runs WHERE id=${target} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, runs: 1 });
    });
    expect(await apply()).toEqual({ applied: true, runs: 1 });
    expect(await apply()).toEqual({ applied: true, runs: 0 });
    expect(
      await sql`SELECT id FROM check_runs WHERE id IN ${sql([target, digest])} AND idempotency_key='expired:'||id::text`,
    ).toHaveLength(2);
    expect(
      await sql`SELECT id FROM check_runs WHERE id IN ${sql(protectedRuns)} AND idempotency_key NOT LIKE 'expired:%'`,
    ).toHaveLength(3);
  });

  async function seed(org: string, hours: number, state = 'completed', registered = true) {
    const request = randomUUID(),
      run = randomUUID();
    await sql`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
      VALUES (${request},${org},'{}','completed',${request},'input',${request},now(),now())`;
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state,completed_at)
      VALUES (${run},${request},'[]',${run},'input',${state},now()-${hours}*interval '1 hour')`;
    await sql`UPDATE agent_requests SET latest_run_id=${run} WHERE id=${request}`;
    if (registered) await sql`INSERT INTO agents(request_id,record) VALUES (${request},'{}')`;
    await sql`INSERT INTO steps(request_id,name,data,completed_at)
      SELECT ${request},name,'{}',now()-interval '800 hours'
      FROM unnest(ARRAY['wallet:owner','provision','challenge:agent','approval:publish','approved-observation:publish','other']) AS name`;
    return request;
  }

  async function proof(org: string, hours = 721) {
    const id = randomUUID();
    await sql`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
        VALUES (${id},${org},'{}','participant_action_required',${id},'scope',${id},now()-interval '800 hours',now()-interval '721 hours')`;
    await sql`INSERT INTO consent_records(request_id,organization_id,operator,statement_sha256,signature,verified_at,expires_at)
        VALUES (${id},${org},'0x'||repeat('a',40),repeat('b',64),'fixture',now()-interval '810 hours',now()-${hours}*interval '1 hour')`;
    return id;
  }

  it('expires signed observations before their consent proof only after reconciliation', async () => {
    const workspace = (await createOrganization(sql, 'Approvals')).organization_id;
    async function observation(org: string = workspace, hours = 721, purpose = 'publication') {
      const id = await proof(org);
      const acceptedAt = Math.floor(Date.now() / 1000) - 805 * 3600;
      const challenge = {
        requestId: id,
        organizationId: org,
        operator: '0x' + 'a'.repeat(40),
        purpose,
        issuedAt: acceptedAt - 1,
        expiresAt: acceptedAt + 60,
      };
      await sql`INSERT INTO steps(request_id,name,data,completed_at) VALUES
        (${id},${'approved-observation:' + purpose},${sql.json({ challenge, signature: 'fixture', acceptedAt })},now()-${hours}*interval '1 hour')`;
      return id;
    }
    const publication = await observation();
    const policy = await observation(workspace, 721, 'account_policy');
    const pending = await observation();
    const mismatch = await observation();
    const withdrawn = await observation();
    const held = [
      pending,
      mismatch,
      withdrawn,
      await observation(other),
      await observation(workspace, 719),
      await observation(workspace, 721, 'unknown'),
    ];
    await sql`INSERT INTO steps(request_id,name,data) VALUES (${pending},'approval:publication','{}')`;
    await sql`UPDATE steps SET data=jsonb_set(data,'{challenge,operator}','"different"') WHERE request_id=${mismatch}`;
    await sql`UPDATE consent_records SET revoked_at=now() WHERE request_id=${withdrawn}`;
    const args = ['approval-history', workspace];
    const apply = [...args, '--apply', '--workspace-cleared'];
    const consents = ['consents', workspace, '--apply', '--workspace-cleared'];
    expect(await retentionCommand(sql, consents)).toEqual({ applied: true, consents: 0 });
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, steps: 2 });
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow('Usage');
    await sql.begin(async (tx) => {
      await tx`SELECT request_id FROM steps WHERE request_id=${publication} FOR UPDATE`;
      expect(await retentionCommand(sql, apply)).toEqual({ applied: true, steps: 1 });
      expect(await sql`SELECT name FROM steps WHERE request_id=${policy}`).toHaveLength(0);
    });
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, steps: 1 });
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, steps: 0 });
    expect(await retentionCommand(sql, consents)).toEqual({ applied: true, consents: 2 });
    expect(
      await sql`SELECT request_id FROM steps WHERE request_id IN ${sql(held)} AND name LIKE 'approved-observation:%'`,
    ).toHaveLength(held.length);
  });

  it('expires closed consent proofs but preserves withdrawals and unsettled requests', async () => {
    const workspace = (await createOrganization(sql, 'Consent')).organization_id;
    const eligible = await proof(workspace);
    const foreign = await proof(other);
    const recent = await proof(workspace, 719);
    const withdrawn = await proof(workspace);
    const queued = await proof(workspace);
    const approval = await proof(workspace);
    const active = await proof(workspace);
    await sql`UPDATE consent_records SET revoked_at=now()-interval '750 hours' WHERE request_id=${withdrawn}`;
    await sql`UPDATE agent_requests SET deadline=now()+interval '1 hour' WHERE id=${active}`;
    await sql`INSERT INTO steps(request_id,name,data) VALUES (${approval},'approved-observation:publication','{}')`;
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash) VALUES (${randomUUID()},${queued},'[]','queued','scope')`;
    const args = ['consents', workspace];
    const apply = [...args, '--apply', '--workspace-cleared'];
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, consents: 1 });
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow('Usage');
    await sql.begin(async (tx) => {
      await tx`SELECT request_id FROM consent_records WHERE request_id=${eligible} FOR UPDATE`;
      expect(await retentionCommand(sql, apply)).toEqual({ applied: true, consents: 0 });
    });
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, consents: 1 });
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, consents: 0 });
    expect(await sql`SELECT input_hash FROM agent_requests WHERE id=${eligible}`).toEqual([
      { input_hash: 'scope' },
    ]);
    expect(
      await sql`SELECT request_id FROM consent_records WHERE request_id=${eligible}`,
    ).toHaveLength(0);
    expect(
      await sql`SELECT request_id FROM consent_records WHERE request_id IN ${sql([foreign, recent, withdrawn, queued, approval, active])}`,
    ).toHaveLength(6);
  });

  it('retires final evidence without exposing previous results or resetting a check to pending', async () => {
    const workspace = (await createOrganization(sql, 'Reports')).organization_id;
    async function report(org: string = workspace, hours = 721) {
      const id = await seed(org, hours);
      await sql`DELETE FROM steps WHERE request_id=${id}`;
      await sql`UPDATE agent_requests SET input='{"checks":["runtime","sample_task"],"reference":"fixture"}',
        deadline=now()-interval '721 hours', setup_expires_at=now()-interval '800 hours' WHERE id=${id}`;
      await sql`UPDATE check_runs SET result='{"signature":"private"}' WHERE request_id=${id}`;
      await sql`INSERT INTO check_outcomes SELECT latest_run_id,'runtime','{"result":"reachable","detail":{"url":"private"}}'
        FROM agent_requests WHERE id=${id}`;
      await sql`INSERT INTO participant_checks VALUES (${id},'operator_consent','{"result":"verified"}')`;
      return id;
    }
    const eligible = await report();
    const prior = randomUUID();
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state,created_at,completed_at)
      VALUES (${prior},${eligible},'[]','early','early','completed',now()-interval '801 hours',now()-interval '800 hours')`;
    await sql`INSERT INTO check_outcomes VALUES (${prior},'sample_task','{"result":"passed","detail":{"value":"private"}}')`;
    const pending = await report();
    const approval = await report();
    const unsettled = await report();
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash)
      VALUES (${randomUUID()},${pending},'[]','active','active')`;
    await sql`INSERT INTO steps(request_id,name,data) VALUES (${approval},'approved-observation:publication','{}')`;
    await sql`INSERT INTO outbox(id,request_id,run_id,url,envelope,state)
      SELECT ${randomUUID()},id,latest_run_id,'https://example.org','{}','dead' FROM agent_requests WHERE id=${unsettled}`;
    const withdrawn = await report();
    await sql`INSERT INTO consent_records(request_id,organization_id,operator,statement_sha256,signature,verified_at,expires_at,revoked_at)
      VALUES (${withdrawn},${workspace},'0x'||repeat('a',40),repeat('b',64),'fixture',now()-interval '810 hours',now()-interval '721 hours',now()-interval '750 hours')`;
    const keep = [
      pending,
      approval,
      unsettled,
      withdrawn,
      await report(other),
      await report(workspace, 719),
    ];
    const args = ['final-reports', workspace];
    const apply = [...args, '--apply', '--workspace-cleared'];
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, runs: 2 });
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow('Usage');
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM agent_requests WHERE id=${eligible} FOR UPDATE`;
      expect(await retentionCommand(sql, apply)).toEqual({ applied: true, runs: 0 });
    });
    // Force the final write to fail after the markers and participant deletion.
    await sql`ALTER TABLE check_runs ADD CONSTRAINT fixture_keep_result CHECK (result IS NOT NULL) NOT VALID`;
    try {
      await expect(retentionCommand(sql, apply)).rejects.toMatchObject({ code: '23514' });
      expect(
        await sql`SELECT request_id FROM participant_checks WHERE request_id=${eligible}`,
      ).toHaveLength(1);
      expect(
        await sql`SELECT run_id FROM check_outcomes WHERE run_id=${prior} AND outcome->>'result'='passed'`,
      ).toHaveLength(1);
    } finally {
      await sql`ALTER TABLE check_runs DROP CONSTRAINT fixture_keep_result`;
    }
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, runs: 2 });
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, runs: 0 });
    const [request] = await sql<RequestRow[]>`SELECT * FROM agent_requests WHERE id=${eligible}`;
    const view = await requestView(sql, request!);
    for (const check of [view.checks.runtime, view.checks.sample_task])
      expect(checkOutcomeSchema.parse(check)).toEqual({
        result: 'unavailable',
        method: 'retention_expired',
        observed_at: expect.any(String),
      });
    expect(await sql`SELECT * FROM participant_checks WHERE request_id=${eligible}`).toHaveLength(
      0,
    );
    expect(
      await sql`SELECT id FROM check_runs WHERE request_id=${eligible} AND result IS NULL`,
    ).toHaveLength(2);
    expect(
      await sql`SELECT id FROM check_runs WHERE request_id IN ${sql(keep)} AND result IS NOT NULL`,
    ).toHaveLength(keep.length);
  });

  it('removes obsolete results without losing carried checks or delivery evidence', async () => {
    const request = await seed(organization, 1);
    const [latest] = await sql`SELECT latest_run_id AS id FROM agent_requests WHERE id=${request}`;
    await sql`UPDATE check_runs SET result='{"current":true}' WHERE id=${latest!.id}`;
    await sql`INSERT INTO check_outcomes VALUES (${latest!.id},'runtime','{"current":true}')`;
    const prior = async (hours: number, orgRequest = request) => {
      const id = randomUUID();
      await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state,created_at,completed_at,result)
        VALUES(${id},${orgRequest},'[]',${id},'input','completed',date_trunc('day',now())-interval '40 days',now()-${hours}*interval '1 hour','{"old":true}')`;
      await sql`INSERT INTO check_outcomes VALUES (${id},'runtime','{}'),(${id},'sample_task','{}')`;
      return id;
    };
    const old = await prior(720),
      recent = await prior(719),
      foreign = await prior(800, await seed(other, 1)),
      dead = await prior(800);
    await sql`INSERT INTO outbox(id,request_id,run_id,url,envelope,state) VALUES(gen_random_uuid(),${request},${dead},'https://example.org','{}','dead')`;
    const apply = () => checkHistoryRetention(sql, organization, { mode: 'apply', hold: false });
    await expect(checkHistoryRetention(sql, organization, { mode: 'apply' })).rejects.toThrow(
      'hold',
    );
    expect(await checkHistoryRetention(sql, organization)).toEqual({ applied: false, runs: 1 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM agent_requests WHERE id=${request} FOR UPDATE`;
      expect((await apply()).runs).toBe(0);
    });
    expect((await apply()).runs).toBe(1);
    expect((await apply()).runs).toBe(0);
    expect(await sql`SELECT result,idempotency_key FROM check_runs WHERE id=${old}`).toMatchObject([
      { result: null, idempotency_key: old },
    ]);
    expect(await sql`SELECT name FROM check_outcomes WHERE run_id=${old}`).toMatchObject([
      { name: 'sample_task' },
    ]);
    await sql`INSERT INTO check_outcomes VALUES (${latest!.id},'sample_task','{"current":true}')`;
    expect((await apply()).runs).toBe(1);
    expect(await sql`SELECT name FROM check_outcomes WHERE run_id=${old}`).toHaveLength(0);
    expect(
      await sql`SELECT id FROM check_runs WHERE id IN ${sql([latest!.id, recent, dead, foreign])} AND result IS NOT NULL`,
    ).toHaveLength(4);
  });

  it('expires redundant setup steps without removing approvals or unfinished provisioning', async () => {
    const old = await seed(organization, 337);
    const protectedIds = [
      await seed(other, 500),
      await seed(organization, 335),
      await seed(organization, 500, 'running'),
      await seed(organization, 500, 'completed', false),
    ];
    await sql`UPDATE steps SET completed_at=now() WHERE request_id=${old} AND name='challenge:agent'`;
    await expect(qualificationRetention(sql, organization, { mode: 'apply' })).rejects.toThrow(
      'hold',
    );
    expect(await qualificationRetention(sql, organization)).toEqual({ applied: false, steps: 2 });
    const apply = () =>
      qualificationRetention(sql, organization, { mode: 'apply', hold: false, batch: 1 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM agent_requests WHERE id=${old} FOR UPDATE`;
      expect((await apply()).steps).toBe(0);
    });
    expect((await apply()).steps).toBe(1);
    expect((await apply()).steps).toBe(1);
    expect((await apply()).steps).toBe(0);
    const remaining = await sql`SELECT name FROM steps WHERE request_id=${old} ORDER BY name`;
    expect(remaining.map((row) => row.name)).toEqual([
      'approval:publish',
      'approved-observation:publish',
      'challenge:agent',
      'other',
    ]);
    expect(await sql`SELECT * FROM agents WHERE request_id=${old}`).toHaveLength(1);
    expect(await sql`SELECT * FROM steps WHERE request_id IN ${sql(protectedIds)}`).toHaveLength(
      24,
    );
  });

  it('refuses maintenance against a changed migration ledger before writing', async () => {
    const workspace = (await createOrganization(sql, 'Preflight')).organization_id;
    await sql`UPDATE organizations SET disabled=true,archived_at=now()-interval '15 days' WHERE id=${workspace}`;
    const [migration] =
      await sql`SELECT version,checksum FROM leash_migrations ORDER BY version DESC LIMIT 1`;
    await sql`UPDATE leash_migrations SET checksum=repeat('f',64) WHERE version=${migration!.version}`;
    try {
      await expect(
        retentionCommand(sql, ['archives', workspace, '--apply', '--workspace-cleared']),
      ).rejects.toThrow('ledger');
      expect(await sql`SELECT name FROM organizations WHERE id=${workspace}`).toMatchObject([
        { name: 'Preflight' },
      ]);
    } finally {
      await sql`UPDATE leash_migrations SET checksum=${migration!.checksum} WHERE version=${migration!.version}`;
    }
  });

  it('previews a bounded workspace inventory without exposing data or accepting apply', async () => {
    const workspace = (await createOrganization(sql, 'Private label')).organization_id;
    await sql`UPDATE organizations SET disabled=true,archived_at=now()-interval '15 days' WHERE id=${workspace}`;
    const args = ['overview', workspace];
    const report = await retentionCommand(sql, args);
    expect(report).toMatchObject({
      applied: false,
      workspace: {
        archives: { names: 1 },
        usage: { charges: 0 },
        'participant-github': { nonces: 0 },
      },
    });
    expect(JSON.stringify(report)).not.toContain(workspace);
    expect(JSON.stringify(report)).not.toContain('Private label');
    await expect(
      retentionCommand(sql, [...args, '--apply', '--workspace-cleared']),
    ).rejects.toThrow('Usage');
    await expect(retentionCommand(sql, ['overview', randomUUID()])).rejects.toThrow('workspace');
    expect(await sql`SELECT name FROM organizations WHERE id=${workspace}`).toMatchObject([
      { name: 'Private label' },
    ]);
  });

  it('expires only stale approval challenges or exact duplicates of preserved evidence', async () => {
    const workspace = (await createOrganization(sql, 'Approvals')).organization_id;
    const setup = async (
      hours: number,
      kind: 'unsigned' | 'signed' | 'different' | 'duplicate',
      org: string = workspace,
    ) => {
      const request = await seed(org, 400);
      await sql`UPDATE agent_requests SET setup_expires_at=now()-${hours}*interval '1 hour' WHERE id=${request}`;
      await sql`INSERT INTO steps(request_id,name,data,completed_at)
        SELECT ${request},'approval:publication',jsonb_build_object('challenge',jsonb_build_object(
        'requestId',${request}::text,'organizationId',${org}::text,'purpose','publication',
        'expiresAt',floor(extract(epoch FROM now()-interval '400 hours')))),now()-interval '400 hours'`;
      if (kind !== 'unsigned')
        await sql`UPDATE steps SET data=data||'{"signature":"fixture","acceptedAt":1}'::jsonb WHERE request_id=${request} AND name='approval:publication'`;
      if (kind === 'duplicate' || kind === 'different')
        await sql`INSERT INTO steps(request_id,name,data,completed_at)
        SELECT request_id,'approved-observation:publication',data,completed_at FROM steps WHERE request_id=${request} AND name='approval:publication'`;
      if (kind === 'different')
        await sql`UPDATE steps SET data=data||'{"signature":"other"}'::jsonb WHERE request_id=${request} AND name='approved-observation:publication'`;
      return request;
    };
    const unsigned = await setup(336, 'unsigned'),
      duplicate = await setup(337, 'duplicate');
    const keep = [
      await setup(335, 'unsigned'),
      await setup(338, 'signed'),
      await setup(338, 'different'),
      await setup(338, 'unsigned', other),
    ];
    const args = ['approval-setup', workspace];
    const apply = () => retentionCommand(sql, [...args, '--apply', '--workspace-cleared']);
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow('Usage');
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, steps: 2 });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM agent_requests WHERE id=${unsigned} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, steps: 1 });
    });
    expect(await apply()).toEqual({ applied: true, steps: 1 });
    expect(await apply()).toEqual({ applied: true, steps: 0 });
    expect(
      await sql`SELECT name FROM steps WHERE request_id IN ${sql(keep)} AND name='approval:publication'`,
    ).toHaveLength(4);
    expect(
      await sql`SELECT name FROM steps WHERE request_id=${duplicate} AND name='approved-observation:publication'`,
    ).toHaveLength(1);
  });

  it('expires participant GitHub setup separately from installation access', async () => {
    const setup = async (hours: number, workspace = organization, state = 'completed') => {
      const request = await seed(workspace, hours, state);
      await sql`UPDATE agent_requests SET setup_expires_at=now()-interval '340 hours',
        deadline=now()-${hours}*interval '1 hour' WHERE id=${request}`;
      await sql`INSERT INTO github_install_nonces(nonce,request_id,used_at)
        VALUES(${request},${request},now()-interval '340 hours')`;
      await sql`INSERT INTO github_installations(request_id,installation_id,github_user_id,github_login,repo,permissions,repository_selection,verified_at)
        VALUES (${request},42,123,'private-login','org/repo','{}','selected',now()-interval '340 hours')`;
      return request;
    };
    const old = await setup(336),
      fresh = await setup(335),
      running = await setup(337, organization, 'running'),
      foreign = await setup(337, other),
      dead = await setup(337);
    await sql`INSERT INTO outbox(id,request_id,run_id,url,envelope,state)
      SELECT gen_random_uuid(),id,latest_run_id,'https://example.org','{}','dead' FROM agent_requests WHERE id=${dead}`;
    await sql`INSERT INTO github_install_nonces(nonce,request_id) VALUES(${randomUUID()},${old})`;
    const args = ['participant-github', organization];
    const apply = () => retentionCommand(sql, [...args, '--apply', '--workspace-cleared']);
    await sql`CREATE TABLE installation_hold (request_id uuid PRIMARY KEY REFERENCES github_installations(request_id))`;
    await sql`INSERT INTO installation_hold VALUES (${old})`;
    await expect(apply()).rejects.toMatchObject({ code: '23503' });
    await sql`DELETE FROM installation_hold WHERE request_id=${old}`;
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow('Usage');
    expect(await retentionCommand(sql, args)).toEqual({
      applied: false,
      nonces: 4,
      installations: 1,
    });
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM agent_requests WHERE id=${old} FOR UPDATE`;
      expect(await apply()).toEqual({ applied: true, nonces: 3, installations: 0 });
    });
    expect(await apply()).toEqual({ applied: true, nonces: 1, installations: 1 });
    expect(await apply()).toEqual({ applied: true, nonces: 0, installations: 0 });
    expect(
      await sql`SELECT request_id FROM github_installations WHERE request_id IN ${sql([fresh, running, foreign, dead])}`,
    ).toHaveLength(4);
    expect(
      await sql`SELECT request_id FROM github_install_nonces WHERE request_id IN ${sql([old, foreign])}`,
    ).toHaveLength(2);
    expect(await sql`SELECT id FROM agent_requests WHERE id=${old}`).toHaveLength(1);
  });
});
