import type { TransactionSql } from 'postgres';
import { rateLimit, sha256, type Database } from './database.js';

// Charge attempts outside the authentication transaction so failed proofs count too.
export function limitAuthSource(sql: Database, ip: string, phase: 'start' | 'finish') {
  return rateLimit(sql, 'auth:' + phase + ':' + sha256(ip), 60);
}

// Only verified identities may spend the shared account budget. Roll back with session creation.
export function limitAuthAccount(tx: TransactionSql, accountId: string) {
  return rateLimit(tx, 'auth:account:' + accountId, 10);
}
