import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { connectDatabase, createOrganization, migrate } from '../src/database.js';
import { plan, reserveExecution, workspaceUsage } from '../src/plan.js';

const url = process.env.TEST_DATABASE_URL;
it.skipIf(!url)(
  'reserves the last daily slots atomically and reuses the first claim across UTC days',
  async () => {
    const schema = 'limits_' + randomUUID().replaceAll('-', '');
    const sql = connectDatabase(url!, schema);
    try {
      await sql`CREATE SCHEMA ${sql(schema)}`;
      await migrate(sql);
      const { organization_id: org } = await createOrganization(sql, 'East');
      const { organization_id: other } = await createOrganization(sql, 'West');
      const claim = (kind: 'comment' | 'read' | 'research', id = randomUUID(), workspace = org) =>
        sql.begin((tx) => reserveExecution(tx, workspace, id, kind));
      const old = randomUUID();
      await sql`INSERT INTO platform_execution_usage(organization_id,operation_id,kind,charged_at)
   VALUES (${org},${old},'comment',clock_timestamp()-interval '1 day')`;
      expect(await claim('comment', old)).toBe(true);
      const same = randomUUID();
      expect(await Promise.all([claim('comment', same), claim('comment', same)])).toEqual([
        true,
        true,
      ]);
      expect(await workspaceUsage(sql, org)).toMatchObject({ executions: 1, comments: 1 });
      const comments = await Promise.all(Array.from({ length: 12 }, () => claim('comment')));
      expect(comments.filter(Boolean)).toHaveLength(9);
      expect(await claim('comment')).toBe(false);
      expect(await claim('comment', same)).toBe(true);
      const mixed = await Promise.all(
        Array.from({ length: 45 }, (_, i) => claim(i % 2 ? 'read' : 'research')),
      );
      expect(mixed.filter(Boolean)).toHaveLength(40);
      expect(await claim('research')).toBe(false);
      expect(await claim('comment', randomUUID(), other)).toBe(true);
      const report = await workspaceUsage(sql, org);
      expect(report).toMatchObject({
        executions: plan.dailyExecutions,
        comments: plan.dailyComments,
      });
      expect(new Date(report.resets_at).toISOString()).toMatch(/T00:00:00.000Z$/);
      expect(await workspaceUsage(sql, other)).toMatchObject({ executions: 1, comments: 1 });
      await expect(sql`DELETE FROM platform_execution_usage`).rejects.toThrow();
    } finally {
      await sql`DROP SCHEMA IF EXISTS ${sql(schema)} CASCADE`;
      await sql.end();
    }
  },
  30000,
);
