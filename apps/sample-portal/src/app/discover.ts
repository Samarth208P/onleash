'use server';
import {
  createIdentityClient,
  resolveOnleashIdentity,
  readAccountPolicy,
  readResearchReceipt,
} from '@onleash/identity';
import { z } from 'zod';

const address = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((s) => s as `0x${string}`);
const digest = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/)
  .transform((s) => s as `0x${string}`);
const receiptInput = z.object({ requestId: z.string().uuid(), expectedResultHash: digest });

export async function discover(name: string, requestId: string, expectedResultHash: string) {
  if (typeof name !== 'string' || !name.trim() || name.length > 255)
    return { ok: false as const, error: 'Enter a direct subname of onleash.eth.' };
  const wantsReceipt = Boolean(requestId || expectedResultHash);
  const input = receiptInput.safeParse({ requestId, expectedResultHash });
  if (wantsReceipt && !input.success)
    return {
      ok: false as const,
      error: 'Enter both the expected request ID and its 32-byte research digest.',
    };
  const rpc = process.env.LEASH_SEPOLIA_RPC_URL;
  if (!rpc)
    return { ok: false as const, error: 'Sepolia discovery is not configured on this portal.' };
  try {
    const client = createIdentityClient(rpc);
    const { identity, outcome } = await resolveOnleashIdentity(client, name.trim());
    if (!identity)
      return {
        ok: false as const,
        error:
          'Identity ' +
          outcome.result +
          ' (' +
          (outcome.detail?.reason ?? 'readback incomplete') +
          ').',
      };
    const account = identity.governed_account;
    const receipt = address.safeParse(process.env.LEASH_RECEIPT_ADDRESS);
    const result = {
      name: identity.name,
      endpoint: identity.endpoint,
      owner: identity.owner,
      token: identity.registry.agent_id,
      account: account?.address,
      block: outcome.evidence?.[0]?.ref,
    };
    if (!wantsReceipt || !input.success) return { ok: true as const, result };
    if (!account || !receipt.success)
      return {
        ok: false as const,
        error: 'A governed account and a trusted receipt contract are required.',
      };
    const [policy, observation] = await Promise.all([
      readAccountPolicy(
        client,
        account.address as `0x${string}`,
        {
          operator: address.parse(account.operator),
          broadcaster: address.parse(account.broadcaster),
          executor: address.parse(account.executor),
          recovery: address.parse(account.recovery),
          receipt: receipt.data,
        },
        input.data.requestId,
      ),
      readResearchReceipt({
        client,
        account: address.parse(account.address),
        receipt: receipt.data,
        ...input.data,
      }),
    ]);
    return {
      ok: true as const,
      result: { ...result, policy: policy.result, receipt: observation.result },
    };
  } catch {
    return { ok: false as const, error: 'Could not complete the Sepolia read. Try again later.' };
  }
}
