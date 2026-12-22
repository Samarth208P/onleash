import { vi, expect } from 'vitest';
import type { Database } from '../src/database.js';

export async function duringRevocation(sql: Database, id: string, issue: () => Promise<number>) {
  const pending = await sql.begin(async (tx) => {
    await tx`UPDATE platform_connections SET revoked_at=clock_timestamp() WHERE id=${id}`;
    let finished = false;
    const response = issue().finally(() => {
      finished = true;
    });
    // Commit only once issuance has blocked on this transaction or finished.
    await vi.waitFor(
      async () => {
        const [row] = await tx`SELECT EXISTS(SELECT FROM pg_locks
          WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting`;
        expect(row!.waiting || finished).toBe(true);
      },
      { timeout: 3000, interval: 25 },
    );
    return { response };
  });
  return pending.response;
}
