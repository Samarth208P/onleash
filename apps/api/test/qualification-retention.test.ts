import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectDatabase, createOrganization, migrate, type Database } from '../src/database.js';
import { qualificationRetention } from '../src/qualification-retention.js';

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
});
