import { localDockerHost } from './local-docker.mjs';
import { lstatSync, readdirSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { writeBackupPair } from './backup-pair.mjs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Restore only into a fresh, randomly named database on this Compose project.
const mode = process.argv[2] ?? 'drill';
const coverage = mode === 'coverage';
const retention = mode === 'retention';
if (!['drill', 'backup', 'inventory', 'coverage', 'retention', 'verify', 'expire'].includes(mode))
  throw Error(
    'Use drill, backup, inventory, retention, coverage <first-run-UTC> <interval-minutes>, verify <id> [--legacy-captured-at <UTC>] or expire <id> [--apply]',
  );
const stored = mode === 'verify' || mode === 'expire';
const apply = mode === 'expire' && process.argv[4] === '--apply';
const reviewed = mode === 'verify' && process.argv[4] === '--legacy-captured-at';
const args = process.argv.slice(3);
if (args.length !== (reviewed ? 3 : apply || coverage ? 2 : stored ? 1 : 0))
  throw Error('Unexpected arguments');
const id = stored ? process.argv[3] : randomBytes(16).toString('hex');
if (!/^[a-f0-9]{32}$/.test(id ?? '')) throw Error('Invalid backup identifier');
const project = process.env.ONLEASH_RESTORE_PROJECT ?? 'onleash-owner';
if (!['onleash-owner', 'onleash-rehearsal'].includes(project))
  throw Error('Expected a local owner or rehearsal project');
const root = join(homedir(), '.onleash');
const storage = project === 'onleash-owner' ? root : join(root, 'rehearsal');
const backupDir = join(storage, 'backups');
const keyDir = join(storage, 'recovery-keys');
const keyPath = join(keyDir, id + '.key');
const archivePath = join(backupDir, id + '.enc');
const db = 'restore_' + randomBytes(8).toString('hex');
let dockerHost;
function pg(args, input, { quiet = false } = {}) {
  dockerHost ??= localDockerHost();
  return execFileSync(
    'docker',
    ['--host', dockerHost, 'compose', '-p', project, 'exec', '-T', 'postgres', ...args],
    {
      input,
      stdio: ['pipe', 'pipe', quiet ? 'ignore' : 'inherit'],
      maxBuffer: 128 * 1024 * 1024,
    },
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
function checkDirectories({ create = false } = {}) {
  // Check each parent before creating children so a linked directory cannot redirect writes.
  for (const dir of new Set([root, storage, backupDir, keyDir])) {
    if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw Error('Expected private backup directories');
  }
}
function checkPair(archive = archivePath, recovery = keyPath) {
  checkDirectories();
  return [archive, recovery].map((path) => {
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) throw Error('Expected unshared regular backup files');
    return [stat.dev, stat.ino, stat.size, stat.ctimeNs].join('/');
  });
}
const original = stored ? checkPair() : [];
const key = stored ? readFileSync(keyPath) : randomBytes(32);
function capture() {
  const createdAt = Date.now();
  const before = snapshot('leash');
  const archive = pg(['pg_dump', '-U', 'leash', '-Fc', '-n', 'public', '--no-acl', 'leash']);
  if (before !== snapshot('leash'))
    throw Error('Database changed during backup. Retry while idle.');
  const iv = randomBytes(12);
  const encrypt = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(
    JSON.stringify({ id, project, createdAt, before, archive: archive.toString('base64') }),
  );
  const ciphertext = Buffer.concat([encrypt.update(plaintext), encrypt.final()]);
  return Buffer.concat([iv, encrypt.getAuthTag(), ciphertext]);
}
function open(bytes, recoveryKey = key) {
  const decrypt = createDecipheriv('aes-256-gcm', recoveryKey, bytes.subarray(0, 12));
  decrypt.setAuthTag(bytes.subarray(12, 28));
  const plaintext = Buffer.concat([decrypt.update(bytes.subarray(28)), decrypt.final()]);
  try {
    const payload = JSON.parse(plaintext.toString());
    if (typeof payload?.before !== 'string' || !payload.before.trim()) throw Error();
    if (typeof payload.archive !== 'string') throw Error();
    const archive = Buffer.from(payload.archive, 'base64');
    // The decoder tolerates stray characters. Capture always emits canonical base64.
    if (
      archive.toString('base64') !== payload.archive ||
      !archive.subarray(0, 5).equals(Buffer.from('PGDMP')) ||
      archive.length <= 5
    )
      throw Error();
    return { ...payload, archive };
  } catch {
    // Parser diagnostics can include private backup contents.
    throw Error('Invalid backup payload');
  } finally {
    plaintext.fill(0);
  }
}
const dayMs = 24 * 60 * 60 * 1000;
const retentionMs = 7 * dayMs;
function ageStatus({ createdAt, id: recordedId, project: source }, expectedId, now = Date.now()) {
  // Pre-separation archives remain in the original store. Never accept them in rehearsal.
  if (source === undefined ? project !== 'onleash-owner' : source !== project)
    throw Error('Backup project mismatch');
  if (recordedId === undefined && createdAt === undefined) return 'legacy';
  if (
    recordedId !== expectedId ||
    !Number.isSafeInteger(createdAt) ||
    createdAt <= 0 ||
    createdAt > now
  )
    throw Error('Invalid backup identity or creation time');
  return now - createdAt >= retentionMs ? 'expired' : 'retained';
}

function verifyLegacyAge(archive, timestamp) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(timestamp))
    throw Error('Invalid legacy capture time');
  const captured = Date.parse(timestamp);
  if (
    !Number.isFinite(captured) ||
    captured <= 0 ||
    captured > Date.now() ||
    new Date(captured).toISOString() !== timestamp.replace('Z', '.000Z')
  )
    throw Error('Invalid legacy capture time');
  if (Date.now() - captured >= retentionMs) throw Error('Backup expired');

  // Check only the fixed UTC header. Never print the private table of contents.
  let listing;
  try {
    listing = pg(['env', 'TZ=UTC', 'LC_ALL=C', 'pg_restore', '--list'], archive, { quiet: true });
  } catch {
    throw Error('Legacy backup header unavailable');
  }
  const expected = timestamp.slice(0, 19).replace('T', ' ') + ' UTC';
  const header = listing.subarray(0, 128).toString('utf8').split(/\r?\n/);
  if (header[0] !== ';' || header[1] !== '; Archive created at ' + expected)
    throw Error('Legacy backup capture time mismatch');
  if (Date.now() - captured >= retentionMs) throw Error('Backup expired');
}

function scheduleWindows([anchor, minutes]) {
  const first = Date.parse(anchor);
  const now = Date.now();
  const interval = Number(minutes) * 60000;
  if (
    !Number.isFinite(first) ||
    new Date(first).toISOString() !== anchor ||
    first <= 0 ||
    first > now ||
    !/^[1-9]\d*$/.test(minutes) ||
    interval * 2 > retentionMs
  )
    throw Error(
      'Expected a past UTC ISO timestamp with milliseconds and an interval of 1–5040 minutes',
    );
  const current = first + Math.floor((now - first) / interval) * interval;
  return { first, current, previous: current - interval, now };
}

function inventory(windows) {
  checkDirectories();
  const now = windows?.now ?? Date.now();
  let nextExpiry = Infinity;
  const counts = {
    retained: 0,
    expired: 0,
    legacy: 0,
    invalid: 0,
    missingKeys: 0,
    missingArchives: 0,
    unexpected: 0,
    ...(retention && { dueWithinDay: 0 }),
    ...(windows && { previous: false, current: false }),
  };
  function identifiers(dir, suffix) {
    const ids = new Set();
    for (const file of readdirSync(dir)) {
      const name = file.slice(0, -suffix.length);
      if (file.endsWith(suffix) && /^[a-f0-9]{32}$/.test(name)) ids.add(name);
      else counts.unexpected++;
    }
    return ids;
  }
  const archives = identifiers(backupDir, '.enc');
  const keys = identifiers(keyDir, '.key');
  for (const name of archives) {
    if (!keys.delete(name)) {
      counts.missingKeys++;
      continue;
    }
    const archive = join(backupDir, name + '.enc');
    const recovery = join(keyDir, name + '.key');
    let recoveryKey;
    try {
      checkPair(archive, recovery);
      recoveryKey = readFileSync(recovery);
      const payload = open(readFileSync(archive), recoveryKey);
      const status = ageStatus(payload, name, now);
      counts[status]++;
      if (retention && status === 'retained') {
        const expires = payload.createdAt + retentionMs;
        nextExpiry = Math.min(nextExpiry, expires);
        if (expires <= now + dayMs) counts.dueWithinDay++;
      }
      if (windows && status === 'retained' && payload.project === project) {
        const at = payload.createdAt;
        if (at >= windows.first && at <= windows.now) {
          if (at >= windows.current) counts.current = true;
          else if (at >= windows.previous) counts.previous = true;
        }
      }
    } catch {
      counts.invalid++;
    } finally {
      recoveryKey?.fill(0);
    }
  }
  counts.missingArchives = keys.size;
  if (retention)
    counts.nextExpiryUtc = Number.isFinite(nextExpiry) ? new Date(nextExpiry).toISOString() : null;
  return counts;
}

function run() {
  const sealed = stored ? readFileSync(archivePath) : capture();
  const payload = open(sealed);
  const { before, archive } = payload;
  const status = ageStatus(payload, id);
  if (status === 'legacy') {
    if (!reviewed) throw Error('Legacy backup requires independent age review');
    verifyLegacyAge(archive, process.argv[5]);
  } else {
    if (reviewed) throw Error('Unexpected legacy capture time');
    const expired = status === 'expired';
    if (mode === 'expire') {
      if (!apply) {
        process.stdout.write(expired ? 'Backup eligible for expiry\n' : 'Backup retained\n');
        return;
      }
      if (!expired) throw Error('Backup retention window still active');
      if (checkPair().some((value, index) => value !== original[index]))
        throw Error('Backup changed during review');
      unlinkSync(keyPath);
      try {
        unlinkSync(archivePath);
      } catch {
        throw Error('Recovery key removed. Inspect remaining encrypted archive ' + id);
      }
      process.stdout.write('Expired local archive and matching recovery key ' + id + '\n');
      return;
    }
    if (expired) throw Error('Backup expired');
  }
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
      archive,
    );
    if (before !== snapshot(db)) throw Error('Restored ledger or row counts differ');
    if (mode === 'backup') {
      checkDirectories({ create: true });
      writeBackupPair({ keyPath, archivePath, key, sealed });
      checkPair();
      const storedKey = readFileSync(keyPath);
      try {
        if (!storedKey.equals(key) || !readFileSync(archivePath).equals(sealed))
          throw Error('Stored backup differs from the verified pair');
      } finally {
        storedKey.fill(0);
      }
      process.stdout.write('Encrypted local database backup ' + id + '\n');
    }
    process.stdout.write(
      'Restored the local schema and matched ledger checksums and entity counts.\n',
    );
  } finally {
    pg(['dropdb', '-U', 'leash', db]);
  }
}
try {
  if (mode === 'inventory' || coverage || retention) {
    const windows = coverage ? scheduleWindows(args) : undefined;
    try {
      const counts = inventory(windows);
      process.stdout.write(JSON.stringify(counts) + '\n');
      const exceptions =
        counts.invalid ||
        counts.missingKeys ||
        counts.missingArchives ||
        counts.unexpected ||
        counts.expired ||
        counts.legacy;
      if (coverage && (!counts.previous || !counts.current || exceptions)) process.exitCode = 1;
      if (retention && exceptions) process.exitCode = 1;
      else if (retention && counts.dueWithinDay) process.exitCode = 2;
    } catch {
      throw Error('Backup inventory unavailable. Check both private directories.');
    }
  } else run();
} finally {
  key.fill(0);
}
