import { randomBytes, createCipheriv } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, existsSync, writeFileSync, rmSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it, expect } from 'vitest';

const script = fileURLToPath(new URL('../../../scripts/docker-restore-check.mjs', import.meta.url));
it('requires authenticated age and explicit expiry of one local archive and its own key', () => {
  const home = mkdtempSync(join(tmpdir(), 'onleash-expiry-'));
  const root = join(home, '.onleash');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: 'utf8',
      timeout: 5000,
    });
  const create = (age?: number, corrupt = false, wrongId = false) => {
    const id = randomBytes(16).toString('hex');
    const archive = join(root, 'backups', id + '.enc');
    const keyFile = join(root, 'recovery-keys', id + '.key');
    const key = randomBytes(32),
      iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const payload = JSON.stringify({
      id: wrongId ? randomBytes(16).toString('hex') : id,
      createdAt: age === undefined ? undefined : Date.now() - age * 3600000,
      before: 'synthetic',
      archive: 'fixture',
    });
    const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
    const tag = cipher.getAuthTag();
    if (corrupt) tag.fill(0);
    writeFileSync(archive, Buffer.concat([iv, tag, ciphertext]));
    writeFileSync(keyFile, key);
    return { id, archive, keyFile, exists: () => [existsSync(archive), existsSync(keyFile)] };
  };
  try {
    for (const folder of ['backups', 'recovery-keys'])
      mkdirSync(join(root, folder), { recursive: true });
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
      create(169, true),
      create(169, false, true),
      shared,
    ]) {
      expect(run('expire', guarded.id, '--apply').status).toBe(1);
      expect(guarded.exists()).toEqual([true, true]);
    }
    const applied = run('expire', old.id, '--apply');
    expect(applied.status).toBe(0);
    expect(applied.stdout).toContain('Expired');
    expect(old.exists()).toEqual([false, false]);
    expect(shared.exists()).toEqual([true, true]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 20000);
