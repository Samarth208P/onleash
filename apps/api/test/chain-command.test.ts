import { describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { qualifiedDigest, type CheckOutcome } from '@onleash/shared';
import { runChainCommand, signerRpc } from '../src/chain-command.js';
import type { Database } from '../src/database.js';

describe('chain command inputs', () => {
  it('rejects a complete sequence without signer selection before database or chain access', async () => {
    await expect(
      promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          fileURLToPath(new URL('../src/cli.ts', import.meta.url)),
          'chain',
          'complete',
          '11111111-2222-4333-8444-555555555555',
          '--broadcast',
        ],
        {
          cwd: fileURLToPath(new URL('../../../', import.meta.url)),
          env: {
            ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
            DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/never_connect',
            DATABASE_SCHEMA: 'public',
          },
          timeout: 20000,
        },
      ),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Set LEASH_RECEIPT_SIGNER explicitly to wallet or runtime'),
    });
  }, 25000);
  it('requires receipt signer selection before reading state or contacting a wallet', async () => {
    const sql = vi.fn();
    await expect(
      runChainCommand(
        sql as unknown as Database,
        ['receipt', '11111111-2222-4333-8444-555555555555', '--broadcast'],
        { LEASH_RUNTIME_URL: 'https://research.example', LEASH_RUNTIME_SECRET: 's'.repeat(32) },
      ),
    ).rejects.toThrow('Set LEASH_RECEIPT_SIGNER explicitly');
    expect(sql).not.toHaveBeenCalled();
  });
  it('accepts a local wallet endpoint without credentials or a redirect parameter', () => {
    expect(signerRpc('http://127.0.0.1:8545')).toBe('http://127.0.0.1:8545/');
    for (const url of [
      'https://public.example',
      'http://127.0.0.1.example',
      'http://user@127.0.0.1',
      'http://127.0.0.1/?token=x',
    ])
      expect(() => signerRpc(url)).toThrow();
  });
  it('selects a single fresh qualified research digest and refuses ambiguity, stale data or empty results', () => {
    const now = Date.now(),
      hash = '0x' + '12'.repeat(32);
    const o: CheckOutcome = {
      result: 'passed',
      observed_at: new Date(now - 1000).toISOString(),
      expires_at: new Date(now + 5000).toISOString(),
      detail: { rubric: 'repo-summary-v1' },
      evidence: [{ kind: 'task_digest', ref: hash }],
    };
    expect(qualifiedDigest(o, now)).toBe(hash);
    for (const patch of [
      { expires_at: 'bad' },
      { result: 'failed' as const },
      { observed_at: new Date(now - 300001).toISOString() },
      { detail: {} },
      { evidence: [...o.evidence!, ...o.evidence!] },
      { evidence: [{ kind: 'task_digest', ref: '0x' + '00'.repeat(32) }] },
    ])
      expect(() => qualifiedDigest({ ...o, ...patch }, now)).toThrow();
  });
});
