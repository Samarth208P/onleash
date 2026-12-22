import { describe, expect, it } from 'vitest';
import { connectDatabase } from '../src/database.js';

describe('hosted Postgres connection requirements', () => {
  it('requires session pooling for Supabase workers', () => {
    expect(() =>
      connectDatabase('postgres://user:example@aws-0-ap-south-1.pooler.supabase.com:6543/postgres'),
    ).toThrow('session pooling');
  });
  it('verifies Supabase TLS with the public CA and bounds each process pool', async () => {
    const sql = connectDatabase(
      'postgres://user:example@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=disable',
      'leash',
    );
    try {
      expect(sql.options.max).toBe(5);
      expect(sql.options.ssl).toMatchObject({ rejectUnauthorized: true });
      expect(sql.options.ssl).toHaveProperty('ca', expect.stringContaining('BEGIN CERTIFICATE'));
      expect(sql.options.connection.search_path).toBe('leash');
    } finally {
      await sql.end({ timeout: 1 });
    }
  });
  it('uses direct Neon connections with certificate verification and a bounded pool', async () => {
    expect(() =>
      connectDatabase('postgres://ep-example-pooler.region.aws.neon.tech/neondb'),
    ).toThrow('direct');
    const sql = connectDatabase(
      'postgres://ep-example.region.aws.neon.tech/neondb?sslmode=disable',
      'leash',
    );
    try {
      expect(sql.options.max).toBe(5);
      expect(sql.options.ssl).toEqual({ rejectUnauthorized: true });
      expect(sql.options.connection.options).toBe('-c search_path=leash');
      expect(sql.options.connection.search_path).toBe('leash');
    } finally {
      await sql.end({ timeout: 1 });
    }
  });
  it('preserves non-TLS loopback tests and rejects schema injection', async () => {
    expect(() => connectDatabase('postgres://localhost/test', 'leash;drop schema public')).toThrow(
      'schema',
    );
    const sql = connectDatabase('postgres://localhost/test', 'test_fixture');
    try {
      expect(sql.options.max).toBe(10);
      expect(sql.options.connection.search_path).toBe('test_fixture');
    } finally {
      await sql.end({ timeout: 1 });
    }
  });
});
