import { describe, expect, it, vi } from 'vitest';
import {
  qualificationSteps,
  runQualificationPlan,
  type QualificationStep,
} from '../src/services/qualification-plan.js';

const requestId = '11111111-2222-4333-8444-555555555555';
const args = ['complete', requestId, '--broadcast'];
const tx = '0x' + '1'.repeat(64);
const account = '0x' + '2'.repeat(40);
function result(step: QualificationStep): unknown {
  if (step === 'authorize') return tx;
  if (step === 'account')
    return { chain_id: 11155111, address: account, evidence: [{ kind: 'transaction', ref: tx }] };
  if (step === 'publish')
    return {
      name: 'proof-' + 'a'.repeat(32) + '.onleash.eth',
      approved_name: 'proof-' + 'a'.repeat(32) + '.onleash.eth',
      registry: { chain_id: 11155111, standard: 'ERC-8004', address: account, agent_id: '1' },
      evidence: [{ kind: 'transaction', ref: tx }],
    };
  return { result: 'verified', evidence: [{ kind: 'transaction', ref: tx }] };
}

describe('approved qualification command sequence', () => {
  it('runs each existing command sequentially with the same request and explicit broadcast flag', async () => {
    let active = false;
    const run = vi.fn(async ([step]: string[]) => {
      expect(active).toBe(false);
      active = true;
      await Promise.resolve();
      active = false;
      return result(step as QualificationStep);
    });
    const outcome = await runQualificationPlan(args, run);
    expect(run.mock.calls).toEqual(
      qualificationSteps.map((step) => [[step, requestId, '--broadcast']]),
    );
    expect(outcome.status).toBe('chain_steps_completed');
    expect(outcome.completed_steps).toEqual(qualificationSteps);
    expect(outcome.transactions).toEqual(qualificationSteps.map((step) => ({ step, hash: tx })));
    expect(outcome.next_action).toContain('does not establish qualified admission');
  });

  it.each([
    ['complete', requestId],
    ['complete', requestId, '--broadcast', '--skip-approval'],
    ['complete', requestId, '--force'],
    ['complete', '../request', '--broadcast'],
    ['complete', 'AAAAAAAA-2222-4333-8444-555555555555', '--broadcast'],
    ['publish', requestId, '--broadcast'],
  ])(
    'refuses malformed or unapproved command arguments before invoking a step: %s',
    async (...argv) => {
      const run = vi.fn();
      await expect(runQualificationPlan(argv, run)).rejects.toThrow('Usage: chain complete');
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('rejects an unapproved name even with a valid registry result', async () => {
    const outcome = await runQualificationPlan(args, async ([step]) =>
      step === 'publish'
        ? { ...(result('publish') as object), name: 'proof-' + 'b'.repeat(32) + '.onleash.eth' }
        : result(step as QualificationStep),
    );
    expect(outcome).toMatchObject({
      status: 'action_required',
      failed_step: 'publish',
      reason: 'readback_not_verified',
    });
  });

  it.each(qualificationSteps)(
    'stops at %s and sanitizes an approval/provider failure',
    async (failed) => {
      const run = vi.fn(async ([step]: string[]) => {
        if (step === failed) throw Error('https://wallet.example/private-token signed-payload');
        return result(step as QualificationStep);
      });
      const outcome = await runQualificationPlan(args, run);
      const index = qualificationSteps.indexOf(failed);
      expect(outcome).toMatchObject({
        status: 'action_required',
        failed_step: failed,
        reason: 'operation_failed',
        completed_steps: qualificationSteps.slice(0, index),
      });
      expect(run).toHaveBeenCalledTimes(index + 1);
      expect(JSON.stringify(outcome)).not.toMatch(/private-token|signed-payload/);
    },
  );

  it.each(['policy', 'receipt'] as const)(
    'does not advance when %s readback is unavailable',
    async (failed) => {
      const run = vi.fn(async ([step]: string[]) =>
        step === failed
          ? { result: 'unavailable', detail: { error: 'secret' } }
          : result(step as QualificationStep),
      );
      const outcome = await runQualificationPlan(args, run);
      expect(outcome).toMatchObject({
        status: 'action_required',
        failed_step: failed,
        reason: 'readback_not_verified',
      });
      expect(run).toHaveBeenCalledTimes(qualificationSteps.indexOf(failed) + 1);
      expect(JSON.stringify(outcome)).not.toContain('secret');
    },
  );

  it('retries through the same journaled commands without changing request IDs or adding a skip flag', async () => {
    let failedOnce = false;
    const run = vi.fn(async ([step]: string[]) => {
      if (step === 'publish' && !failedOnce) {
        failedOnce = true;
        throw Error('Renew approval');
      }
      return result(step as QualificationStep);
    });
    expect((await runQualificationPlan(args, run)).status).toBe('action_required');
    expect((await runQualificationPlan(args, run)).status).toBe('chain_steps_completed');
    expect(run.mock.calls.map(([argv]) => argv)).toEqual([
      ...qualificationSteps.slice(0, 3).map((step) => [step, requestId, '--broadcast']),
      ...qualificationSteps.map((step) => [step, requestId, '--broadcast']),
    ]);
  });

  it('includes only public transaction hashes and permits verified receipt readback without a new transaction', async () => {
    const run = vi.fn(async ([step]: string[]) => {
      if (step === 'receipt')
        return { result: 'verified', evidence: [{ kind: 'block', ref: '11155111:42' }] };
      const value = result(step as QualificationStep);
      return typeof value === 'object' && value
        ? { ...value, unexpected_secret: 'do-not-print' }
        : value;
    });
    const outcome = await runQualificationPlan(args, run);
    expect(outcome.status).toBe('chain_steps_completed');
    expect(outcome.transactions).toHaveLength(4);
    expect(JSON.stringify(outcome)).not.toContain('do-not-print');
  });
});
