import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { connectDatabase, createOrganization, migrate } from './database.js';

const command = process.argv[2];
if (command === 'notification-targets') {
  try {
    const { notificationTargets } = await import('./notifications.js');
    process.stdout.write(JSON.stringify(notificationTargets()) + '\n');
  } catch {
    console.error('Check the private notification webhook configuration.');
    process.exitCode = 1;
  }
} else if (command === 'keygen') {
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
} else if (command === 'retention') {
  const url = process.env.RETENTION_DATABASE_URL;
  const schema = process.env.RETENTION_DATABASE_SCHEMA;
  if (!url || !schema)
    throw new Error('RETENTION_DATABASE_URL and RETENTION_DATABASE_SCHEMA are required');
  const { retentionCommand, RetentionInputError } = await import('./retention-command.js');
  try {
    const sql = connectDatabase(url, schema);
    try {
      process.stdout.write(
        JSON.stringify(await retentionCommand(sql, process.argv.slice(3))) + '\n',
      );
    } finally {
      await sql.end();
    }
  } catch (error) {
    // Database errors can contain connection details and private row data.
    console.error(
      error instanceof RetentionInputError
        ? error.message
        : 'Retention failed. Check database access, schema and migration ledger.',
    );
    process.exitCode = 1;
  }
} else {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const sql = connectDatabase(process.env.DATABASE_URL, process.env.DATABASE_SCHEMA ?? 'public');
  try {
    if (command === 'release-registration') {
      const { releaseRegistration } = await import('./registration-review.js');
      process.stdout.write(
        JSON.stringify(await releaseRegistration(sql, process.argv.slice(3))) + '\n',
      );
    } else if (command === 'workspace') {
      const { workspaceControl } = await import('./workspace-control.js');
      process.stdout.write(
        JSON.stringify(await workspaceControl(sql, process.argv.slice(3))) + '\n',
      );
    } else if (command === 'suspend-github') {
      const { suspendGithubLogin } = await import('./provider-suspension.js');
      process.stdout.write(
        JSON.stringify(await suspendGithubLogin(sql, process.argv.slice(3))) + '\n',
      );
    } else if (command === 'dispatch') {
      const { dispatchCommand } = await import('./dispatch-command.js');
      process.stdout.write(
        JSON.stringify(await dispatchCommand(sql, process.argv.slice(3))) + '\n',
      );
    } else if (command === 'chain') {
      const { runChainCommand } = await import('./chain-command.js');
      const { runQualificationPlan } = await import('./services/qualification-plan.js');
      const { receiptSignerConfig } = await import('./services/receipt-signer.js');
      const { BaseError } = await import('viem');
      const argv = process.argv.slice(3);
      // Validate signer selection before any earlier qualification step can broadcast.
      if (argv[0] === 'complete') receiptSignerConfig(process.env);
      const operation =
        argv[0] === 'complete'
          ? runQualificationPlan(argv, (step) => runChainCommand(sql, step))
          : runChainCommand(sql, argv);
      const result = await operation.catch((error: unknown) => {
        // Provider errors may include signed bytes or credentials embedded in an RPC URL.
        if (error instanceof BaseError)
          throw new Error(
            'Wallet or Sepolia RPC operation failed. Check signer access, fee cap and journal before retrying.',
          );
        throw error;
      });
      process.stdout.write(
        JSON.stringify(result, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) + '\n',
      );
      if (
        typeof result === 'object' &&
        result !== null &&
        'status' in result &&
        result.status === 'action_required'
      )
        process.exitCode = 1;
    } else if (command === 'migrate') {
      await migrate(sql);
      process.stdout.write('Migrations applied.\n');
    } else if (command === 'organization')
      process.stdout.write(
        `${JSON.stringify(await createOrganization(sql, process.argv[3] ?? ''))}\n`,
      );
    else
      throw new Error(
        'Commands: release-registration <closed-account-id> github|wallet CASE-<number> --reviewed, suspend-github <account-uuid> <github-id> <case-uuid> --provider-confirmed, workspace status|suspend|resume, dispatch status|stop|resume, migrate, organization <name>, keygen <path>, chain <action> <request-id>; chain complete <request-id> --broadcast',
      );
  } finally {
    await sql.end();
  }
}
