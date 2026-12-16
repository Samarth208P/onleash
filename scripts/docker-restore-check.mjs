import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Restore only into a fresh, randomly named database on this Compose project.
const mode = process.argv[2] ?? 'drill';
if (!['drill', 'backup', 'verify'].includes(mode)) throw Error('Use drill, backup, or verify <id>');
const id = mode === 'verify' ? process.argv[3] : randomBytes(16).toString('hex');
if (!/^[a-f0-9]{32}$/.test(id ?? '')) throw Error('Invalid backup identifier');
const backupDir = join(homedir(), '.onleash', 'backups');
const keyDir = join(homedir(), '.onleash', 'recovery-keys');
const keyPath = join(keyDir, id + '.key');
const archivePath = join(backupDir, id + '.enc');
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
    'SELECT version, checksum FROM leash_migrations ORDER BY version; SELECT count(*) FROM platform_accounts; SELECT count(*) FROM platform_agents; SELECT count(*) FROM platform_connections; SELECT count(*) FROM platform_actions; SELECT count(*) FROM platform_action_attempts; SELECT count(*) FROM platform_action_receipts; SELECT count(*) FROM platform_action_transitions; SELECT count(*) FROM platform_jobs; SELECT count(*) FROM outbox; SELECT count(*) FROM platform_agent_audit; SELECT count(*) FROM platform_agent_keys;',
  ]).toString();
const key = mode === 'verify' ? readFileSync(keyPath) : randomBytes(32);
function capture() {
  const before = snapshot('leash');
  const archive = pg(['pg_dump', '-U', 'leash', '-Fc', '-n', 'public', '--no-acl', 'leash']);
  if (before !== snapshot('leash'))
    throw Error('Database changed during backup. Retry while idle.');
  const iv = randomBytes(12);
  const encrypt = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify({ before, archive: archive.toString('base64') }));
  const ciphertext = Buffer.concat([encrypt.update(plaintext), encrypt.final()]);
  return Buffer.concat([iv, encrypt.getAuthTag(), ciphertext]);
}
const sealed = mode === 'verify' ? readFileSync(archivePath) : capture();
function open(bytes) {
  const decrypt = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decrypt.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([decrypt.update(bytes.subarray(28)), decrypt.final()]).toString(),
  );
}
const { before, archive } = open(sealed);
const restored = Buffer.from(archive, 'base64');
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
      '--no-acl',
      '-d',
      db,
    ],
    restored,
  );
  if (before !== snapshot(db)) throw Error('Restored ledger or row counts differ');
  if (mode === 'backup') {
    mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    mkdirSync(keyDir, { recursive: true, mode: 0o700 });
    writeFileSync(keyPath, key, { mode: 0o600, flag: 'wx' });
    writeFileSync(archivePath, sealed, { mode: 0o600, flag: 'wx' });
    process.stdout.write('Encrypted local database backup ' + id + '\n');
  }
  process.stdout.write(
    'Restored the local schema and matched ledger checksums and entity counts.\n',
  );
} finally {
  pg(['dropdb', '-U', 'leash', db]);
  key.fill(0);
}
