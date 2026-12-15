import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { connectDatabase, createOrganization, migrate } from './database.js';

const command = process.argv[2];
if (command === 'keygen') {
  const path = process.argv[3];
  if (!path) throw new Error('Usage: cli keygen <private-key-file-outside-repository>');
  const { privateKey } = generateKeyPairSync('ed25519');
  await writeFile(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), {
    mode: 0o600,
    flag: 'wx',
  });
  process.stdout.write(
    `Signing key created. Store this setup secret securely:\n${randomBytes(32).toString('base64url')}\n`,
  );
} else {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const sql = connectDatabase(process.env.DATABASE_URL, process.env.DATABASE_SCHEMA ?? 'public');
  try {
    if (command === 'migrate') {
      await migrate(sql);
      process.stdout.write('Migrations applied.\n');
    } else if (command === 'organization')
      process.stdout.write(
        `${JSON.stringify(await createOrganization(sql, process.argv[3] ?? ''))}\n`,
      );
    else throw new Error('Commands: migrate, organization <name>, keygen <path>');
  } finally {
    await sql.end();
  }
}
