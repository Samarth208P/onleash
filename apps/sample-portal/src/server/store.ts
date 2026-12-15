import postgres from 'postgres';
import { supabaseCa } from './supabase-ca';

export type Unlock = {
  request_id: string;
  run_id: string;
  unlocked: boolean;
  status: string;
  message: string;
  reference: string | null;
  issued_at: Date;
  decided_at: Date;
};

/** What the webhook receiver remembers: processed deliveries and the latest decision per request. */
export interface PortalStore {
  seen(deliveryId: string): Promise<boolean>;
  /** Records the delivery and keeps the decision unless a newer signed run was already decided. */
  record(deliveryId: string, unlock: Omit<Unlock, 'decided_at'>): Promise<void>;
  unlock(requestId: string): Promise<Unlock | null>;
}

export function memoryStore(): PortalStore {
  const deliveries = new Set<string>(),
    unlocks = new Map<string, Unlock>();
  return {
    async seen(id) {
      return deliveries.has(id);
    },
    async record(id, unlock) {
      deliveries.add(id);
      const prior = unlocks.get(unlock.request_id);
      if (!prior || prior.issued_at <= unlock.issued_at)
        unlocks.set(unlock.request_id, { ...unlock, decided_at: new Date() });
    },
    async unlock(requestId) {
      return unlocks.get(requestId) ?? null;
    },
  };
}

export function postgresStore(url: string, schema = 'portal', initialize = true): PortalStore {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('Invalid portal schema');
  const hosted = /\.(supabase\.co|pooler\.supabase\.com)$/.test(new URL(url).hostname);
  // One connection per serverless instance; no prepared statements, so transaction pooling works.
  const sql = postgres(url, {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { search_path: schema },
    ...(hosted ? { ssl: { rejectUnauthorized: true, ca: supabaseCa } } : {}),
  });
  let ready: Promise<unknown> | undefined;
  // The portal owns only this schema. Creating it here keeps setup to one environment variable.
  const setup = () =>
    (ready ??= sql
      .begin(async (tx) => {
        if (!initialize) {
          await tx.unsafe(`SELECT delivery_id FROM ${schema}.deliveries LIMIT 0`);
          await tx.unsafe(`SELECT request_id FROM ${schema}.unlocks LIMIT 0`);
          return;
        }
        await tx.unsafe(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
        await tx.unsafe(`CREATE TABLE IF NOT EXISTS ${schema}.deliveries (
          delivery_id uuid PRIMARY KEY,
          request_id uuid NOT NULL,
          received_at timestamptz NOT NULL DEFAULT now())`);
        await tx.unsafe(`CREATE TABLE IF NOT EXISTS ${schema}.unlocks (
          request_id uuid PRIMARY KEY,
          run_id uuid NOT NULL,
          unlocked boolean NOT NULL,
          status text NOT NULL,
          message text NOT NULL,
          reference text,
          issued_at timestamptz NOT NULL,
          decided_at timestamptz NOT NULL DEFAULT now())`);
      })
      .catch((error: unknown) => {
        ready = undefined;
        throw error;
      }));
  return {
    async seen(id) {
      await setup();
      return (await sql`SELECT 1 FROM deliveries WHERE delivery_id = ${id}`).length > 0;
    },
    async record(id, u) {
      await setup();
      await sql.begin(async (tx) => {
        await tx`INSERT INTO deliveries(delivery_id, request_id) VALUES (${id}, ${u.request_id}) ON CONFLICT DO NOTHING`;
        await tx`INSERT INTO unlocks(request_id, run_id, unlocked, status, message, reference, issued_at)
          VALUES (${u.request_id}, ${u.run_id}, ${u.unlocked}, ${u.status}, ${u.message}, ${u.reference}, ${u.issued_at})
          ON CONFLICT (request_id) DO UPDATE SET run_id = EXCLUDED.run_id, unlocked = EXCLUDED.unlocked,
            status = EXCLUDED.status, message = EXCLUDED.message, reference = EXCLUDED.reference,
            issued_at = EXCLUDED.issued_at, decided_at = now()
          WHERE unlocks.issued_at <= EXCLUDED.issued_at`;
      });
    },
    async unlock(requestId) {
      await setup();
      const [row] = await sql<Unlock[]>`SELECT * FROM unlocks WHERE request_id = ${requestId}`;
      return row ?? null;
    },
  };
}

let shared: PortalStore | null | undefined;
/** Postgres when configured. Memory only outside production, where losing state is acceptable. */
export function portalStore(): PortalStore | null {
  if (shared !== undefined) return shared;
  const url = process.env.PORTAL_DATABASE_URL;
  shared = url
    ? postgresStore(
        url,
        process.env.PORTAL_DATABASE_SCHEMA || 'portal',
        process.env.NODE_ENV !== 'production',
      )
    : process.env.NODE_ENV === 'production'
      ? null
      : memoryStore();
  return shared;
}
