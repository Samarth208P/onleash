import type { Database } from '../../database.js';

// Reserve one slot immediately before each HTTP call, including pagination
// and read-back. Provider I/O never holds a database transaction open.
export function installationBudget(sql: Database, installation: string) {
  return {
    async reserve() {
      const admitted = await sql`INSERT INTO platform_github_budgets AS b(installation_id,requests)
        VALUES (${installation},1)
        ON CONFLICT (installation_id) DO UPDATE SET
          window_start=CASE WHEN b.window_start<=now()-interval '1 minute' THEN now() ELSE b.window_start END,
          requests=CASE WHEN b.window_start<=now()-interval '1 minute' THEN 1 ELSE b.requests+1 END
        WHERE (b.blocked_until IS NULL OR b.blocked_until<=now())
          AND (b.requests<60 OR b.window_start<=now()-interval '1 minute')
        RETURNING installation_id`;
      if (admitted.length) return 0;
      const [row] = await sql`SELECT ceil(1000 * extract(epoch FROM
        greatest(blocked_until, CASE WHEN requests>=60 THEN window_start+interval '1 minute' END)
        - clock_timestamp())) AS delay FROM platform_github_budgets WHERE installation_id=${installation}`;
      return Math.max(1, Number(row?.delay ?? 1000));
    },
    async defer(ms: number) {
      // A late provider response may arrive after the original window was pruned.
      await sql`INSERT INTO platform_github_budgets AS b(installation_id,blocked_until)
        VALUES (${installation},clock_timestamp()+${ms} * interval '1 millisecond')
        ON CONFLICT (installation_id) DO UPDATE
        SET blocked_until=greatest(b.blocked_until,excluded.blocked_until)`;
    },
  };
}
