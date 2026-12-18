import { z } from 'zod';

export const purposeSchema = z.enum(['publication', 'account_policy']);
export type Purpose = z.infer<typeof purposeSchema>;
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const word = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const field = z.object({ name: z.string(), type: z.string() });
export const previewSchema = z.object({
  purpose: purposeSchema,
  preview: z.record(z.string(), z.unknown()),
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
          issuedAt: z.string().regex(/^\d+$/),
          expiresAt: z.string().regex(/^\d+$/),
        })
        .strict(),
    })
    .strict(),
});
