import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { addressSchema } from '@leash/shared';
import { chainPrivacy, newChainOpening } from '../src/privacy.js';
import { receiptRequestHash } from '../src/governed.js';

describe('Sepolia privacy boundaries', () => {
  it('preserves retries and separates names, account salts, receipts and requests', () => {
    const request = randomUUID(),
      opening = newChainOpening(),
      digest = '0x' + '12'.repeat(32);
    const binding = chainPrivacy(request, opening);
    expect(new Set([request, binding.identityId, binding.accountId]).size).toBe(3);
    expect(binding.resultCommitment(digest)).not.toBe(digest);
    expect(chainPrivacy(request, opening).resultCommitment(digest)).toBe(
      binding.resultCommitment(digest),
    );
    for (const other of [
      chainPrivacy(request, newChainOpening()),
      chainPrivacy(randomUUID(), opening),
    ]) {
      expect(other.label).not.toEqual(binding.label);
      expect(receiptRequestHash(other.accountId)).not.toEqual(
        receiptRequestHash(binding.accountId),
      );
      expect(other.resultCommitment(digest)).not.toEqual(binding.resultCommitment(digest));
    }
    for (const value of ['', opening.toUpperCase(), '0'.repeat(64), opening.slice(2)])
      expect(() => chainPrivacy(request, value)).toThrow();
  });
  it('checks mixed-case Ethereum addresses locally and rejects the zero address', () => {
    const good = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    for (const address of [good, good.toLowerCase()])
      expect(addressSchema.parse(address)).toEqual(address);
    for (const bad of [
      good.replace('A', 'a'),
      good.slice(2),
      '0x' + '0'.repeat(40),
      ' ' + good,
      good + '\n',
    ])
      expect(addressSchema.safeParse(bad).success).toBe(false);
  });
});
