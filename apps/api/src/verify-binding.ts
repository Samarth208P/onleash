import { neonEndpointFingerprint, verifyServiceBinding } from './service-binding.js';

const [command, fingerprint, ...extra] = process.argv.slice(2);
try {
  if (command === 'fingerprint' && fingerprint === undefined) {
    const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.LEASH_MIGRATION_DATABASE_URL;
    if (!url) throw Error();
    console.log(neonEndpointFingerprint(url));
  } else if ((command === 'api' || command === 'worker') && fingerprint && !extra.length) {
    const count = await verifyServiceBinding(command, fingerprint);
    console.log(`Verified ${command} database binding against ${count} migrations.`);
  } else {
    throw Error();
  }
} catch {
  // Driver errors and untrusted input can contain credentials or endpoint details.
  console.error(
    'Database binding check failed. Check the command, service configuration, ledger and grants.',
  );
  process.exitCode = 1;
}
