import { describe, expect, it } from 'vitest';
import { chainEvidence, evidenceLink, parseRejection, testEth } from '../src/lib/chain-evidence';

const hash = '0x5d2929229026b8fd236e8959310955a380b0655de4114155d7de4c94beffd253';

describe('chain evidence', () => {
  it('takes the allowed outcome from the mined receipt submission', () => {
    expect(chainEvidence.allowed.hash).toBe(hash);
    expect(chainEvidence.allowed.block).toBe('12276825');
    expect(chainEvidence.allowed.innerExecution).toBe('COMPLETED');
    expect(chainEvidence.allowed.account).toBe(chainEvidence.account);
  });

  it('takes the rejected outcome from the published mined rejection', () => {
    expect(chainEvidence.rejected).toEqual({
      transaction_hash: '0x7e8dc19f7f03bf03c88971aa54847cab36816559b67154cc3dccf1b3aaeae91e',
      block_number: '12277394',
      decoded_error: 'TargetNotWhitelisted',
      forbidden_target: '0xab666b18dBAE69184EAc3170EDfA1228837EDC53',
      fee_paid_wei: '1714475194',
    });
  });

  it('lists every other successful transaction as setup, with readable steps', () => {
    expect(chainEvidence.setup).toHaveLength(9);
    expect(chainEvidence.setup.map((t) => t.hash)).not.toContain(hash);
    expect(chainEvidence.setup[0]!.step).toBe('Governed account created');
    expect(chainEvidence.setup.some((t) => t.step === 'ENS record: agent-endpoint')).toBe(true);
  });

  it('links only Sepolia transactions, blocks and addresses', () => {
    expect(evidenceLink('transaction', hash)).toBe(`https://sepolia.etherscan.io/tx/${hash}`);
    expect(evidenceLink('block', 'eip155:11155111:12276825')).toBe(
      'https://sepolia.etherscan.io/block/12276825',
    );
    expect(evidenceLink('block', 'eip155:1:12276825')).toBeUndefined();
    expect(evidenceLink('operator', '0xab666b18dBAE69184EAc3170EDfA1228837EDC53')).toBe(
      'https://sepolia.etherscan.io/address/0xab666b18dBAE69184EAc3170EDfA1228837EDC53',
    );
    expect(evidenceLink('transaction', 'not-a-hash')).toBeUndefined();
    expect(evidenceLink('github_repository', 'Samarth208P/onleash')).toBeUndefined();
  });

  it('formats small fees in gwei and larger ones as test ETH, without scientific notation', () => {
    expect(testEth('465878100529')).toBe('466 gwei of test ETH');
    expect(testEth('1714475194')).toBe('1.71 gwei of test ETH');
    expect(testEth('99999999999999')).toBe('100,000 gwei of test ETH');
    expect(testEth('100000000000000')).toBe('0.0001 test ETH');
    expect(testEth('1000000000000000000')).toBe('1 test ETH');
  });

  describe('rejection record', () => {
    const account = chainEvidence.account;
    const requestId = chainEvidence.requestId;
    const mined = {
      version: 1,
      status: 'mined_rejection',
      chain_id: 11155111,
      request_id: requestId,
      account,
      forbidden_target: '0xab666b18dBAE69184EAc3170EDfA1228837EDC53',
      decoded_error: 'TargetNotWhitelisted',
      transaction_hash: '0x' + 'ab'.repeat(32),
      block_number: '12300000',
      fee_paid_wei: '210000000',
    };

    it('shows nothing while the rejection has not run', () => {
      expect(parseRejection({ status: 'not_run' }, requestId, account)).toBeNull();
    });

    it('reads a mined rejection for the same request and account', () => {
      expect(parseRejection(mined, requestId, account)).toEqual({
        transaction_hash: mined.transaction_hash,
        block_number: '12300000',
        decoded_error: 'TargetNotWhitelisted',
        forbidden_target: mined.forbidden_target,
        fee_paid_wei: '210000000',
      });
    });

    it('fails the build on a record that does not match or is malformed', () => {
      for (const bad of [
        {},
        { ...mined, status: 'prepared' },
        { ...mined, request_id: '11111111-2222-4333-8444-555555555555' },
        { ...mined, account: mined.forbidden_target },
        { ...mined, chain_id: 1 },
        { ...mined, decoded_error: 'Unauthorized' },
        { ...mined, transaction_hash: '0x1234' },
        { ...mined, block_number: '-1' },
      ])
        expect(() => parseRejection(bad, requestId, account)).toThrow();
    });
  });
});
