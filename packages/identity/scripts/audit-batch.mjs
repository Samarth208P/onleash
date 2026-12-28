import { readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import {
  createIdentityClient,
  prepareAuditBatch,
  readAuditAnchor,
  verifyAuditProof,
} from '../dist/index.js';

// Chain queries only use the public transaction and independently trusted deployment.
const [mode, organization, keyFile, inputFile, output, ...extra] = process.argv.slice(2);
async function read(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}
async function main() {
  if (
    !['prepare', 'verify', 'verify-anchored'].includes(mode) ||
    !output ||
    extra.length !== (mode === 'verify-anchored' ? 1 : 0)
  )
    throw Error('Invalid arguments');
  const keys = await read(keyFile);
  const input = await read(inputFile);
  if (mode === 'prepare') {
    const { publication, proofs } = prepareAuditBatch(input, keys, organization);
    // Preserve the exact input order. Disclose only one proof to its intended verifier.
    await writeFile(output, JSON.stringify(proofs), { flag: 'wx', mode: 0o600 });
    process.stdout.write(JSON.stringify(publication) + '\n');
  } else {
    let root = output;
    if (mode === 'verify-anchored') {
      const deployment = await read(output);
      const client = createIdentityClient(
        process.env.LEASH_SEPOLIA_RPC_URL ?? 'https://ethereum-sepolia-rpc.publicnode.com',
      );
      const observation = await readAuditAnchor(client, deployment, extra[0]);
      if (observation.status !== 'verified') {
        process.stderr.write('Sepolia anchor verification ' + observation.status + '.\n');
        process.exitCode = 1;
        return;
      }
      root = observation.root;
    }
    if (!verifyAuditProof(input.report, keys, organization, input.proof, root))
      throw Error('Invalid inclusion proof');
    process.stdout.write(
      (mode === 'verify-anchored'
        ? 'Signed report included in a finalized Sepolia anchor.'
        : 'Signed report included in the supplied root.') + ' Current access was not evaluated.\n',
    );
  }
}
try {
  await main();
} catch {
  process.stderr.write(
    'Audit operation failed. Check trusted keys, organization, signed reports, proof and file paths. Use a new output file for each batch.\n',
  );
  process.exitCode = 1;
}
