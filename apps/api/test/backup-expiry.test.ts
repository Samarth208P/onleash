import { randomBytes, createCipheriv } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  existsSync,
  writeFileSync,
  rmSync,
  linkSync,
  copyFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it, expect } from 'vitest';

const script = fileURLToPath(new URL('../../../scripts/docker-restore-check.mjs', import.meta.url));
const dump = Buffer.from('PGDMPfixture').toString('base64');

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'onleash-expiry-'));
  const root = join(home, '.onleash');
  const command =
    (project: string) =>
    (...args: string[]) =>
      spawnSync(process.execPath, [script, ...args], {
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          PATH: home,
          DOCKER_HOST: 'tcp://unavailable.invalid:2375',
          ONLEASH_RESTORE_PROJECT: project,
        },
        encoding: 'utf8',
        timeout: 5000,
      });
  const run = command('onleash-owner');
  const rehearsal = command('onleash-rehearsal');
  const create = (
    age?: number,
    options: {
      corrupt?: boolean;
      wrongId?: boolean;
      legacy?: boolean;
      before?: string;
      archive?: string;
      project?: string;
    } = {},
  ) => {
    const { corrupt, wrongId, legacy, before = 'synthetic', archive: contents = dump } = options;
    const id = randomBytes(16).toString('hex');
    const archive = join(root, 'backups', id + '.enc');
    const keyFile = join(root, 'recovery-keys', id + '.key');
    const key = randomBytes(32),
      iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const createdAt = age === undefined ? undefined : Date.now() - age * 3600000;
    const payload = JSON.stringify({
      project: options.project,
      id: legacy ? undefined : wrongId ? randomBytes(16).toString('hex') : id,
      createdAt,
      before,
      archive: contents,
    });
    const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
    const tag = cipher.getAuthTag();
    if (corrupt) tag.fill(0);
    writeFileSync(archive, Buffer.concat([iv, tag, ciphertext]));
    writeFileSync(keyFile, key);
    return {
      id,
      archive,
      keyFile,
      createdAt,
      exists: () => [existsSync(archive), existsSync(keyFile)],
    };
  };
  const prepare = (dir: string) => {
    for (const folder of ['backups', 'recovery-keys'])
      mkdirSync(join(dir, folder), { recursive: true });
  };
  return { home, root, prepare, run, rehearsal, create };
}

it('flags upcoming and overdue archive deadlines independently of the backup schedule', () => {
  const { home, root, prepare, run, create } = fixture();
  const check = () => run('retention');
  try {
    expect(run('backup').stderr).toContain('Unset DOCKER_HOST');
    expect(check().status).toBe(1);
    prepare(root);
    expect(JSON.parse(check().stdout)).toMatchObject({
      retained: 0,
      dueWithinDay: 0,
      nextExpiryUtc: null,
    });
    const current = create(120);
    expect(check().status).toBe(0);
    const due = create(145);
    const nextExpiryUtc = new Date(due.createdAt! + 168 * 3600000).toISOString();
    const warning = check();
    expect(warning.status).toBe(2);
    expect(JSON.parse(warning.stdout)).toMatchObject({
      retained: 2,
      dueWithinDay: 1,
      expired: 0,
      nextExpiryUtc,
    });
    const overdue = create(168);
    const failure = check();
    expect(failure.status).toBe(1);
    expect(JSON.parse(failure.stdout)).toMatchObject({
      expired: 1,
      dueWithinDay: 1,
      nextExpiryUtc,
    });
    expect(run('retention', '--apply').status).toBe(1);
    for (const pair of [current, due, overdue]) {
      expect(pair.exists()).toEqual([true, true]);
      expect(failure.stdout + failure.stderr).not.toContain(pair.id);
    }
    expect(run('expire', overdue.id, '--apply').status).toBe(0);
    expect(check().status).toBe(2);
    rmSync(due.keyFile);
    expect(check().status).toBe(1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 20000);

it('checks two distinct scheduled windows using authenticated project and capture time', () => {
  const { home, root, prepare, run, create } = fixture();
  try {
    prepare(root);
    const anchor = new Date(Date.now() - 2.5 * 3600000).toISOString();
    const check = () => run('coverage', anchor, '60');
    expect(check().status).toBe(1);
    create(1, { project: 'onleash-owner' });
    create(1.1, { project: 'onleash-owner' });
    create(0.1); // Older envelopes without a bound project cannot prove coverage.
    expect(JSON.parse(check().stdout)).toMatchObject({ previous: true, current: false });
    const fresh = create(0.2, { project: 'onleash-owner' });
    expect(check().status).toBe(0);
    const corrupt = create(0.3, { project: 'onleash-owner', corrupt: true });
    const result = check();
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ previous: true, current: true, invalid: 1 });
    for (const pair of [fresh, corrupt])
      expect(result.stdout + result.stderr).not.toContain(pair.id);
    expect(run('coverage', anchor, '0').status).toBe(1);
    expect(run('coverage', 'invalid', '60').status).toBe(1);
    expect(run('coverage', new Date(Date.now() + 60000).toISOString(), '60').status).toBe(1);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 20000);

it('isolates rehearsals from owner archives, including copied pairs', () => {
  const { home, root, prepare, run, rehearsal, create } = fixture();
  try {
    prepare(root);
    const old = create(168);
    expect(rehearsal('expire', old.id, '--apply').status).toBe(1);
    expect(old.exists()).toEqual([true, true]);
    const isolated = join(root, 'rehearsal');
    prepare(isolated);
    expect(JSON.parse(rehearsal('inventory').stdout).expired).toBe(0);
    for (const pair of [old, create(169, { project: 'onleash-owner' })]) {
      copyFileSync(pair.archive, join(isolated, 'backups', pair.id + '.enc'));
      copyFileSync(pair.keyFile, join(isolated, 'recovery-keys', pair.id + '.key'));
      expect(rehearsal('expire', pair.id, '--apply').status).toBe(1);
      expect(rehearsal('verify', pair.id).stderr).toContain('Backup project mismatch');
      expect(run('expire', pair.id, '--apply').status).toBe(0);
    }
    expect(JSON.parse(rehearsal('inventory').stdout).invalid).toBe(2);
    const foreign = create(169, { project: 'onleash-rehearsal' });
    expect(run('expire', foreign.id, '--apply').status).toBe(1);
    expect(foreign.exists()).toEqual([true, true]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 20000);
it('requires authenticated age and explicit expiry of one local archive and its own key', () => {
  const { home, root, prepare, run, create } = fixture();
  try {
    const missing = run('inventory');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('Backup inventory unavailable');
    expect(missing.stderr).not.toContain(home);
    prepare(root);
    const old = create(168);
    expect(run('expire', old.id).stdout).toContain('eligible');
    expect(old.exists()).toEqual([true, true]);
    expect(run('verify', old.id).stderr).toContain('Backup expired');
    expect(run('expire', old.id, '--force').status).toBe(1);
    expect(run('expire', '../' + old.id, '--apply').status).toBe(1);
    const shared = create(169);
    linkSync(shared.keyFile, join(root, 'other.key'));
    for (const guarded of [
      create(167),
      create(-1),
      create(),
      create(169, { corrupt: true }),
      create(169, { wrongId: true }),
      shared,
    ]) {
      expect(run('expire', guarded.id, '--apply').status).toBe(1);
      expect(guarded.exists()).toEqual([true, true]);
    }
    for (const invalid of [
      create(169, { before: '' }),
      create(169, { archive: '' }),
      create(169, { archive: dump + '!' }),
      create(169, { archive: Buffer.from('unrelated').toString('base64') }),
    ]) {
      for (const [command, ...args] of [['verify'], ['expire'], ['expire', '--apply']] as const) {
        const result = run(command, invalid.id, ...args);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('Invalid backup payload');
        expect(invalid.exists()).toEqual([true, true]);
      }
    }
    const legacy = create(undefined, { legacy: true });
    const capture = (hours: number) =>
      new Date(Date.now() - hours * 3600000).toISOString().slice(0, 19) + 'Z';
    expect(run('verify', legacy.id).stderr).toContain(
      'Legacy backup requires independent age review',
    );
    for (const value of [capture(-1), 'invalid', '2026-02-30T00:00:00Z', '']) {
      expect(run('verify', legacy.id, '--legacy-captured-at', value).stderr).toContain(
        'Invalid legacy capture time',
      );
    }
    expect(run('verify', legacy.id, '--legacy-captured-at', capture(168)).stderr).toContain(
      'Backup expired',
    );
    expect(run('verify', old.id, '--legacy-captured-at', capture(1)).stderr).toContain(
      'Unexpected legacy capture time',
    );
    expect(run('expire', legacy.id, '--apply').stderr).toContain(
      'Legacy backup requires independent age review',
    );
    expect(run('expire', legacy.id, '--legacy-captured-at', capture(169), '--apply').status).toBe(
      1,
    );
    expect(legacy.exists()).toEqual([true, true]);
    const orphanKey = create(100);
    const orphanArchive = create(100);
    rmSync(orphanKey.archive);
    rmSync(orphanArchive.keyFile);
    writeFileSync(join(root, 'backups', 'private-name.enc'), 'unexpected');
    const inventory = run('inventory');
    expect(inventory.status).toBe(0);
    expect(inventory.stderr).toBe('');
    expect(JSON.parse(inventory.stdout)).toEqual({
      retained: 1,
      expired: 1,
      legacy: 1,
      invalid: 9,
      missingKeys: 1,
      missingArchives: 1,
      unexpected: 1,
    });
    expect(run('inventory', '--apply').status).toBe(1);
    expect(legacy.exists()).toEqual([true, true]);
    expect(old.exists()).toEqual([true, true]);
    const applied = run('expire', old.id, '--apply');
    expect(applied.status).toBe(0);
    expect(applied.stdout).toContain('Expired');
    expect(old.exists()).toEqual([false, false]);
    expect(shared.exists()).toEqual([true, true]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 20000);
