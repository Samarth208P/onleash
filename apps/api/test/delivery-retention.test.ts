import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, createOrganization, migrate, type Database } from '../src/database.js';
import { deliveryRetention } from '../src/delivery-retention.js';
import { retentionCommand } from '../src/retention-command.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Delivered webhook retention', () => {
  let schema: string;
  let admin: Database, sql: Database, organization: string, other: string;

  beforeEach(async () => {
    schema = 'test_' + randomUUID().replaceAll('-', '');
    admin = connectDatabase(url!);
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = connectDatabase(url!, schema);
    await migrate(sql);
    organization = (await createOrganization(sql, 'Retention')).organization_id;
    other = (await createOrganization(sql, 'Other')).organization_id;
  });
  afterEach(async () => {
    await sql?.end();
    if (admin) {
      await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  });

  async function seed(org: string, state: string, hours: number) {
    const request = randomUUID(),
      run = randomUUID(),
      delivery = randomUUID();
    await sql`INSERT INTO agent_requests(id,organization_id,input,state,idempotency_key,input_hash,setup_token_hash,setup_expires_at,deadline)
      VALUES (${request},${org},'{}','completed',${request},'input',${request},now(),now())`;
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state,completed_at)
      VALUES (${run},${request},'[]',${run},'input','completed',now())`;
    await sql`INSERT INTO outbox(id,request_id,run_id,url,envelope,state,attempts,last_status,created_at,next_attempt_at)
      VALUES (${delivery},${request},${run},'https://receiver.example/hooks','{"payload":"private"}',${state},1,204,
        now()-${hours}*interval '1 hour',now()-${hours}*interval '1 hour')`;
    await sql`UPDATE outbox SET delivered_at=now()-${hours}*interval '1 hour' WHERE id=${delivery} AND state='delivered'`;
    return delivery;
  }

  it('retires the request destination only after runs and deliveries settle', async () => {
    const workspace = (await createOrganization(sql, 'Destinations')).organization_id;
    async function target(state = 'delivered', org: string = workspace) {
      const delivery = await seed(org, state, 400);
      const [row] = await sql<{ id: string }[]>`UPDATE agent_requests SET
        input='{"reference":"keep","webhook_url":"https://receiver.example/hooks"}',
        deadline=now()-interval '360 hours',setup_expires_at=now()-interval '361 hours'
        WHERE id=(SELECT request_id FROM outbox WHERE id=${delivery}) RETURNING id`;
      await sql`UPDATE check_runs SET completed_at=now()-interval '401 hours' WHERE request_id=${row!.id}`;
      return row!.id;
    }
    const eligible = await target();
    const recent = await target();
    const running = await target();
    const undated = await target();
    const recentRun = await target();
    await sql`UPDATE check_runs SET completed_at=NULL WHERE request_id=${undated}`;
    await sql`UPDATE check_runs SET completed_at=now() WHERE request_id=${recentRun}`;
    const foreign = await target('delivered', other);
    await target('dead');
    await target('pending');
    await sql`UPDATE agent_requests SET deadline=now()-interval '335 hours' WHERE id=${recent}`;
    const run = randomUUID();
    await sql`INSERT INTO check_runs(id,request_id,checks,idempotency_key,input_hash,state)
      VALUES (${run},${running},'[]',${run},'input','running')`;
    const args = ['webhook-targets', workspace];
    const apply = [...args, '--apply', '--workspace-cleared'];
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, targets: 0 });
    await deliveryRetention(sql, workspace, { mode: 'apply', hold: false });
    await deliveryRetention(sql, other, { mode: 'apply', hold: false });
    expect(await retentionCommand(sql, args)).toEqual({ applied: false, targets: 1 });
    await expect(retentionCommand(sql, [...args, '--apply'])).rejects.toThrow();
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM agent_requests WHERE id=${eligible} FOR UPDATE`;
      expect(await retentionCommand(sql, apply)).toEqual({ applied: true, targets: 0 });
    });
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, targets: 1 });
    expect(await retentionCommand(sql, apply)).toEqual({ applied: true, targets: 0 });
    expect(
      await sql`SELECT input,input_hash,idempotency_key FROM agent_requests WHERE id=${eligible}`,
    ).toEqual([{ input: { reference: 'keep' }, input_hash: 'input', idempotency_key: eligible }]);
    expect(
      await sql`SELECT id FROM agent_requests WHERE (organization_id=${workspace} OR id=${foreign})
      AND input ? 'webhook_url'`,
    ).toHaveLength(7);
  });

  it('clears only delivered content beyond its deadline, preserves evidence and skips unresolved or foreign deliveries', async () => {
    const oldest = await seed(organization, 'delivered', 750);
    const aged = await seed(organization, 'delivered', 337);
    const fresh = await seed(organization, 'delivered', 335);
    const pending = await seed(organization, 'pending', 800);
    const dead = await seed(organization, 'dead', 800);
    const foreign = await seed(other, 'delivered', 800);
    await expect(deliveryRetention(sql, organization, { mode: 'apply' })).rejects.toThrow('hold');
    await expect(deliveryRetention(sql, organization, { batch: 501 })).rejects.toThrow('batch');
    expect(await deliveryRetention(sql, organization)).toEqual({ applied: false, deliveries: 2 });
    // A worker or another maintenance batch can hold a candidate without blocking this run.
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM outbox WHERE id=${aged} FOR UPDATE`;
      expect(
        await deliveryRetention(sql, organization, { mode: 'apply', hold: false, batch: 1 }),
      ).toEqual({ applied: true, deliveries: 1 });
      expect(await deliveryRetention(sql, organization, { mode: 'apply', hold: false })).toEqual({
        applied: true,
        deliveries: 0,
      });
    });

    const rows = async () =>
      sql`SELECT id,url,envelope,state,attempts,last_status,delivered_at,content_expired_at FROM outbox ORDER BY id`;
    expect((await rows()).find((row) => row.id === oldest)).toMatchObject({
      url: '',
      envelope: {},
      state: 'delivered',
      attempts: 0,
      last_status: null,
    });
    expect((await rows()).find((row) => row.id === oldest)?.content_expired_at).toBeInstanceOf(
      Date,
    );
    await expect(sql`UPDATE outbox SET state='pending' WHERE id=${oldest}`).rejects.toThrow(
      'Expired delivery is immutable',
    );
    expect((await rows()).find((row) => row.id === aged)).toMatchObject({
      envelope: { payload: 'private' },
    });
    expect(await deliveryRetention(sql, organization, { mode: 'apply', hold: false })).toEqual({
      applied: true,
      deliveries: 1,
    });
    expect(await deliveryRetention(sql, organization, { mode: 'apply', hold: false })).toEqual({
      applied: true,
      deliveries: 0,
    });
    for (const id of [fresh, pending, dead, foreign]) {
      expect((await rows()).find((row) => row.id === id)).toMatchObject({
        url: 'https://receiver.example/hooks',
        envelope: { payload: 'private' },
      });
    }
    expect(
      await sql`INSERT INTO outbox(id,request_id,run_id,url,envelope)
      SELECT gen_random_uuid(),request_id,run_id,'https://receiver.example/hooks','{}' FROM outbox WHERE id=${oldest}
      ON CONFLICT(run_id) DO NOTHING RETURNING id`,
    ).toEqual([]);
    expect(await sql`SELECT count(*)::int AS total FROM check_runs`).toEqual([{ total: 6 }]);
    expect(await sql`SELECT count(*)::int AS total FROM outbox`).toEqual([{ total: 6 }]);
  });
});
