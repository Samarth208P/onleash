import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { connectDatabase, migrate } from '../dist/database.js';

export function restrictedFixture(input) {
  assert.ok(input && URL.canParse(input), 'Expected disposable PostgreSQL');
  const url = new URL(input);
  assert.ok(
    ['postgres:', 'postgresql:'].includes(url.protocol) &&
      url.hostname === '127.0.0.1' &&
      !url.search &&
      !url.hash,
    'Use loopback PostgreSQL',
  );
  const suffix = randomUUID().replaceAll('-', '');
  const schema = 'drill_' + suffix;
  const admin = connectDatabase(url.href, schema);
  const roles = { api: 'api_' + suffix, worker: 'worker_' + suffix };
  const passwords = {
    api: randomBytes(32).toString('hex'),
    worker: randomBytes(32).toString('hex'),
  };
  let created = false;
  async function provision() {
    await admin.begin(async (tx) => {
      await tx`CREATE SCHEMA ${tx(schema)}`;
      for (const role of ['api', 'worker']) {
        // Both interpolated values are generated locally from hex, never supplied by a caller.
        await tx.unsafe(`CREATE ROLE ${roles[role]} LOGIN NOINHERIT PASSWORD '${passwords[role]}'`);
      }
    });
    created = true;
    await migrate(admin);
    const grants = readFileSync(
      new URL('../../../scripts/service-grants.sql', import.meta.url),
      'utf8',
    )
      .replaceAll('onleash_api', roles.api)
      .replaceAll('onleash_worker', roles.worker)
      .replace(/\bleash\b/g, schema);
    await admin.begin(async (tx) => {
      await tx.unsafe(grants);
    });
  }

  function endpoint(role) {
    const urlForRole = new URL(url);
    urlForRole.username = roles[role];
    urlForRole.password = passwords[role];
    return urlForRole.href;
  }
  async function close() {
    try {
      if (created)
        await admin.begin(async (tx) => {
          await tx`DROP SCHEMA ${tx(schema)} CASCADE`;
          await tx`DROP ROLE ${tx(roles.api)}, ${tx(roles.worker)}`;
        });
    } finally {
      await admin.end();
    }
  }

  return { admin, schema, endpoint, provision, close };
}
