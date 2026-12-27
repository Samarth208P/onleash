import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { writeBackupPair } from './backup-pair.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'backup-pair-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    root,
    keyPath: join(root, 'key'),
    archivePath: join(root, 'archive'),
    key: 'secret',
    sealed: 'sealed',
  };
}

for (const part of ['key', 'sealed']) {
  test('removes partial writes on failure during ' + part, (t) => {
    const pair = fixture(t);
    const write = (fd, data, options) => {
      writeFileSync(fd, data.slice(0, 2), options);
      if (data === pair[part]) throw Error('disk full');
    };
    assert.throws(() => writeBackupPair(pair, write), /disk full/);
    assert.deepEqual(readdirSync(pair.root), []);
  });
}

for (const path of ['keyPath', 'archivePath']) {
  test('preserves existing file on collision at ' + path, (t) => {
    const pair = fixture(t);
    writeFileSync(pair[path], 'original');
    assert.throws(() => writeBackupPair(pair), { code: 'EEXIST' });
    assert.equal(readFileSync(pair[path], 'utf8'), 'original');
    assert.equal(readdirSync(pair.root).length, 1);
  });
}

test('persists both parts of a complete backup', (t) => {
  const pair = fixture(t);
  writeBackupPair(pair);
  assert.equal(readFileSync(pair.keyPath, 'utf8'), pair.key);
  assert.equal(readFileSync(pair.archivePath, 'utf8'), pair.sealed);
});
