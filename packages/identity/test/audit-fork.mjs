import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { keccak256 } from 'viem';
import { checkNames } from '@leash/shared';
import {
  createResultSigner,
  prepareAuditBatch,
  readAuditAnchor,
  verifyAuditProof,
} from '../dist/index.js';

/** A disposable chain exercises contract deployment and verification without a public publisher. */
export async function verifyAuditFork(client, wallet) {
  assert.equal(new URL(client.transport.url).hostname, '127.0.0.1');
  assert.equal(wallet.transport.url, client.transport.url);
  assert.match(await client.request({ method: 'web3_clientVersion' }), /anvil/i);
  const snapshot = await client.request({ method: 'evm_snapshot' });
  try {
    const artifact = JSON.parse(
      await readFile(
        new URL('../../../contracts/out/AuditAnchor.sol/AuditAnchor.json', import.meta.url),
        'utf8',
      ),
    );
    const publisher = wallet.account.address;
    const deployment = await wallet.deployContract({
      abi: artifact.abi,
      bytecode: artifact.bytecode.object,
      args: [publisher],
    });
    const { contractAddress: contract } = await client.waitForTransactionReceipt({
      hash: deployment,
    });
    assert(contract);
    // Derive the expected runtime from the compiled artifact, independently of RPC bytecode.
    const code = artifact.deployedBytecode;
    let runtime = code.object;
    for (const slot of Object.values(code.immutableReferences).flat()) {
      assert.equal(slot.length, 32);
      const offset = 2 + 2 * slot.start;
      runtime =
        runtime.slice(0, offset) +
        publisher.slice(2).padStart(64, '0') +
        runtime.slice(offset + 64);
    }
    const pins = { contract, publisher, chainId: 11155111, runtimeHash: keccak256(runtime) };
    const signer = createResultSigner(
      generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
    );
    const org = randomUUID();
    const now = new Date().toISOString();
    const reports = Array.from({ length: 3 }, () => {
      const run = randomUUID();
      return signer.sign({
        version: '1',
        organization_id: org,
        request_id: randomUUID(),
        reference: 'private local fixture',
        run_id: run,
        latest_run_id: run,
        agent: null,
        state: 'action_required',
        requested_checks: ['operator_consent'],
        created_at: now,
        deadline: now,
        issued_at: now,
        expires_at: now,
        failed_steps: ['operator_consent'],
        checks: Object.fromEntries(
          checkNames.map((name) => [
            name,
            { result: name === 'operator_consent' ? 'failed' : 'not_requested', observed_at: now },
          ]),
        ),
      });
    });
    const { publication, proofs } = prepareAuditBatch(reports, signer.jwks, org);
    const hash = await wallet.sendTransaction({
      to: contract,
      data: publication.calldata,
      value: 0n,
    });
    const mined = await client.waitForTransactionReceipt({ hash });
    assert.equal(mined.status, 'success');
    assert.equal((await client.getTransaction({ hash })).input.length, 74);
    await client.request({ method: 'anvil_mine', params: ['0x60'] });
    const observed = await readAuditAnchor(client, pins, hash);
    assert.equal(observed.status, 'verified');
    assert.equal(observed.root, publication.root);
    const dir = await mkdtemp(join(tmpdir(), 'onleash-audit-fixture-'));
    try {
      const cli = fileURLToPath(new URL('../scripts/audit-batch.mjs', import.meta.url));
      const files = { keys: signer.jwks, pins, evidence: { report: reports[0], proof: proofs[0] } };
      for (const [file, content] of Object.entries(files))
        await writeFile(join(dir, file), JSON.stringify(content), { flag: 'wx', mode: 0o600 });
      const response = execFileSync(
        process.execPath,
        [cli, 'verify-anchored', org, 'keys', 'evidence', 'pins', hash],
        {
          cwd: dir,
          encoding: 'utf8',
          timeout: 30000,
          windowsHide: true,
          env: { ...process.env, LEASH_SEPOLIA_RPC_URL: client.transport.url },
        },
      );
      assert.equal(
        response.trim(),
        'Signed report included in a finalized Sepolia anchor. Current access was not evaluated.',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    for (const [index, proof] of proofs.entries()) {
      assert(verifyAuditProof(reports[index], signer.jwks, org, proof, observed.root));
      assert(
        !verifyAuditProof(
          reports[(index + 1) % reports.length],
          signer.jwks,
          org,
          proof,
          observed.root,
        ),
      );
    }
    globalThis.console.log(
      'Passed: local audit publication, bytecode pin, finalized event and private inclusion for three reports.',
    );
  } finally {
    assert(await client.request({ method: 'evm_revert', params: [snapshot] }));
  }
}
