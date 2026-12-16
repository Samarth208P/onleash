import process from 'node:process';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// An ephemeral drill for the local Compose project. No persistent backup file or external database.
const db = 'restore_' + randomBytes(8).toString('hex');
function pg(args, input) {
  return execFileSync(
    'docker',
    ['compose', '-p', 'onleash-owner', 'exec', '-T', 'postgres', ...args],
    { input, maxBuffer: 128 * 1024 * 1024 },
  );
}
const snapshot = (name) =>
  pg([
    'psql',
    '-U',
    'leash',
    '-d',
    name,
    '-At',
    '-c',
    'SELECT version, checksum FROM leash_migrations ORDER BY version; SELECT count(*) FROM platform_accounts; SELECT count(*) FROM platform_agents; SELECT count(*) FROM platform_connections; SELECT count(*) FROM platform_actions; SELECT count(*) FROM platform_action_attempts; SELECT count(*) FROM platform_action_receipts; SELECT count(*) FROM platform_action_transitions; SELECT count(*) FROM platform_jobs; SELECT count(*) FROM outbox;',
  ]).toString();
const before = snapshot('leash');
const key = randomBytes(32),
  iv = randomBytes(12);
const encrypt = createCipheriv('aes-256-gcm', key, iv);
const archive = pg(['pg_dump', '-U', 'leash', '-Fc', '-n', 'public', 'leash']);
const ciphertext = Buffer.concat([encrypt.update(archive), encrypt.final()]);
const decrypt = createDecipheriv('aes-256-gcm', key, iv);
decrypt.setAuthTag(encrypt.getAuthTag());
const restored = Buffer.concat([decrypt.update(ciphertext), decrypt.final()]);
pg(['createdb', '-U', 'leash', db]);
try {
  pg(
    [
      'pg_restore',
      '-U',
      'leash',
      '--clean',
      '--if-exists',
      '--exit-on-error',
      '--no-owner',
      '-d',
      db,
    ],
    restored,
  );
  if (before !== snapshot(db)) throw Error('Restored ledger or row counts differ');
  process.stdout.write(
    'Restored the local schema and matched ledger checksums and entity counts.\n',
  );
} finally {
  pg(['dropdb', '-U', 'leash', db]);
  key.fill(0);
}
