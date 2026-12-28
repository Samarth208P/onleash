import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { prepareAuditBatch, verifyAuditProof } from '@leash/identity';
import { org, report, signer } from './fixtures.js';

describe('historical report inclusion', () => {
  it.each([2, 3, 4, 7, 8, 9, 17])(
    'authenticates each path in a randomized batch of %i reports',
    (size) => {
      const reports = Array.from({ length: size }, () =>
        report({}, false, { run_id: randomUUID() }),
      );
      const { publication, proofs } = prepareAuditBatch(reports, signer.jwks, org);
      const { root, calldata } = publication;
      expect(Object.keys(publication)).toEqual(['root', 'calldata']);
      expect(calldata).toHaveLength(74);
      expect(calldata.slice(10)).toBe(root.slice(2));
      expect(prepareAuditBatch(reports, signer.jwks, org).publication.root).not.toBe(root);
      for (const [index, proof] of proofs.entries()) {
        const signed = reports[index]!;
        expect(verifyAuditProof(signed, signer.jwks, org, proof, root)).toBe(true);
        expect(verifyAuditProof(signed, signer.jwks, randomUUID(), proof, root)).toBe(false);
        expect(verifyAuditProof(signed, signer.jwks, org, proof, '0x00')).toBe(false);
        expect(verifyAuditProof(reports[(index + 1) % size]!, signer.jwks, org, proof, root)).toBe(
          false,
        );
        for (const changes of [
          { salt: 'ab'.repeat(32) },
          { index: index + 1 },
          { size: size + 1 },
          { siblings: proof.siblings.slice(1) },
          { siblings: [...proof.siblings, root] },
        ])
          expect(verifyAuditProof(signed, signer.jwks, org, { ...proof, ...changes }, root)).toBe(
            false,
          );
      }
    },
  );
  it('exports only root and calldata and refuses to overwrite private proofs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'onleash-proof-'));
    try {
      const cli = fileURLToPath(
        new URL('../../../packages/identity/scripts/audit-batch.mjs', import.meta.url),
      );
      const input = [report(), report({}, false, { run_id: randomUUID() })];
      writeFileSync(join(dir, 'keys.json'), JSON.stringify(signer.jwks));
      writeFileSync(join(dir, 'in.json'), JSON.stringify(input));
      const invoke = (...args: string[]) =>
        execFileSync(process.execPath, [cli, ...args], {
          cwd: dir,
          encoding: 'utf8',
          stdio: 'pipe',
        });
      const prepare = () => invoke('prepare', org, 'keys.json', 'in.json', 'private.json');
      const publication = JSON.parse(prepare());
      expect(Object.keys(publication)).toEqual(['root', 'calldata']);
      const source = readFileSync(join(dir, 'private.json'), 'utf8');
      expect(prepare).toThrow();
      expect(readFileSync(join(dir, 'private.json'), 'utf8')).toBe(source);
      writeFileSync(
        join(dir, 'one.json'),
        JSON.stringify({ report: input[1], proof: JSON.parse(source)[1] }),
      );
      expect(invoke('verify', org, 'keys.json', 'one.json', publication.root)).toContain(
        'included',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
  it('rejects forged, duplicate and cross-organization evidence', () => {
    const first = report();
    for (const second of [
      first,
      { ...first, signature: 'x'.repeat(86) },
      report({}, false, { organization_id: randomUUID(), run_id: randomUUID() }),
    ])
      expect(() => prepareAuditBatch([first, second], signer.jwks, org)).toThrow();
  });
});
