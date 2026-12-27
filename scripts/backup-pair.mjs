import { closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs';

export function writeBackupPair({ keyPath, archivePath, key, sealed }, write = writeFileSync) {
  const created = [];
  function persist(path, data) {
    const fd = openSync(path, 'wx', 0o600);
    // Track ownership before the first byte, even if the write fails partway.
    created.push(path);
    try {
      write(fd, data);
    } finally {
      closeSync(fd);
    }
  }

  try {
    persist(keyPath, key);
    persist(archivePath, sealed);
  } catch (error) {
    const failures = [];
    for (const path of created) {
      try {
        unlinkSync(path);
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length)
      throw new AggregateError(failures, 'Incomplete backup requires manual cleanup', {
        cause: error,
      });
    throw error;
  }
}
