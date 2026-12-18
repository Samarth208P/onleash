import { z } from 'zod';
import type { Database } from './database.js';

// Call only after a visible CTE scoped to the authenticated principal.
// Keep timestamps in PostgreSQL so ties retain microsecond precision.
export function pageOrder(sql: Database, query: unknown, size = 200) {
  const { cursor } = z.object({ cursor: z.string().uuid().optional() }).strict().parse(query);
  return sql`SELECT * FROM visible
    ${cursor ? sql`WHERE (created_at,id)<(SELECT created_at,id FROM visible WHERE id=${cursor})` : sql``}
    ORDER BY created_at DESC,id DESC LIMIT ${size + 1}`;
}
export function pageOf<T extends Record<string, unknown>>(rows: T[], size = 200) {
  return {
    items: rows.slice(0, size),
    next_cursor: rows.length > size ? String(rows[size - 1]!.id) : null,
  };
}
