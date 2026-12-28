import { z } from 'zod';
import { addressSchema as address, distinctAddresses } from '@leash/shared';
import { RECEIPT_SELECTOR, RECEIPT_SIGNATURE } from '@leash/identity';

export const purposeSchema = z.enum(['publication', 'account_policy']);
export type Purpose = z.infer<typeof purposeSchema>;
const word = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const field = z.object({ name: z.string(), type: z.string() });
const timestamp = z.string().regex(/^\d{1,11}$/);
const proofName = z.string().regex(/^proof-[0-9a-f]{32}\.onleash\.eth$/);
const publication = z
  .strictObject({
    chain_id: z.literal(11155111),
    metadata: z
      .strictObject({
        name: proofName,
        type: z.literal('https://eips.ethereum.org/EIPS/eip-8004#registration-v1'),
        description: z.literal('Onleash agent'),
        services: z.tuple([z.strictObject({ name: z.literal('ENS'), endpoint: proofName })]),
        active: z.literal(true),
        x402Support: z.literal(false),
        commitment: word,
      })
      .refine((m) => m.name === m.services[0].endpoint),
    operator: address,
    issuer: address,
    record_writer: address,
    registry: address,
    parent_registry: address,
    resolver: address,
    expiry: timestamp,
  })
  .refine((p) => distinctAddresses([p.operator, p.issuer, p.record_writer]));
const policy = z
  .strictObject({
    chain_id: z.literal(11155111),
    proposed_account: address,
    operator: address,
    executor: address,
    broadcaster: address,
    recovery: address,
    receipt: address,
    permission_expiry: z.string().datetime(),
    receipt_format: z.string(),
    address_verification: z.string(),
    selector: z.literal(RECEIPT_SELECTOR),
    function: z.literal(RECEIPT_SIGNATURE),
    signing_actions: z.tuple([z.literal(3)]),
    broadcasting_actions: z.tuple([z.literal(6)]),
    time_lock_seconds: z.literal(86400),
  })
  .refine((p) =>
    distinctAddresses([
      p.operator,
      p.executor,
      p.broadcaster,
      p.recovery,
      p.receipt,
      p.proposed_account,
    ]),
  );
const common = {
  accepted: z.boolean(),
  typed_data: z
    .object({
      domain: z
        .object({
          name: z.literal('Leash Onboarding'),
          version: z.literal('1'),
          chainId: z.literal(11155111),
        })
        .strict(),
      primaryType: z.enum(['PublicationApproval', 'AccountPolicyApproval']),
      types: z.record(z.string(), z.array(field)),
      message: z
        .object({
          requestId: z.string().uuid(),
          organizationId: z.string().uuid(),
          audience: z.string().url(),
          operator: address,
          nonce: word,
          intentDigest: word,
          issuedAt: timestamp,
          expiresAt: timestamp,
        })
        .strict(),
    })
    .strict(),
};
export const previewSchema = z
  .discriminatedUnion('purpose', [
    z.object({ ...common, purpose: z.literal('publication'), preview: publication }),
    z.object({ ...common, purpose: z.literal('account_policy'), preview: policy }),
  ])
  .refine((plan) => {
    const { message, primaryType } = plan.typed_data;
    const lifetime = Number(message.expiresAt) - Number(message.issuedAt);
    return (
      lifetime > 0 &&
      lifetime <= 300 &&
      primaryType ===
        (plan.purpose === 'publication' ? 'PublicationApproval' : 'AccountPolicyApproval') &&
      plan.preview.operator.toLowerCase() === message.operator.toLowerCase()
    );
  });
export type ApprovalPlan = z.infer<typeof previewSchema>;
