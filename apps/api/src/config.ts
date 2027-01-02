import { addressSchema as address } from '@leash/shared';
import { createPrivateKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { isGithubWebOrigin } from './github-origin.js';

// An empty value in a copied .env.example means unset.
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

export async function loadConfig(env = process.env) {
  if (env.ONLEASH_ACTIONS_ENABLED === 'true') {
    const validId = /^[1-9]\d*$/;
    if (!validId.test(env.ONLEASH_GITHUB_APP_ID ?? ''))
      throw Error('Incomplete GitHub action binding');
    if (env.LEASH_EXTERNAL_WORKER !== 'true') {
      try {
        const key = createPrivateKey((env.ONLEASH_GITHUB_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'));
        if (
          key.asymmetricKeyType !== 'rsa' ||
          (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
        )
          throw Error();
      } catch {
        throw Error('GitHub actions require a valid RSA private key on the worker');
      }
    }
  }
  const config = z
    .object({
      DATABASE_URL: z.string().url(),
      DATABASE_SCHEMA: z
        .string()
        .regex(/^[a-z_][a-z0-9_]*$/)
        .default('public'),
      LEASH_SIGNING_KEY_FILE: optional(z.string().min(1)),
      LEASH_SIGNING_KEY: optional(z.string().min(1)),
      LEASH_SETUP_SECRET: z.string().min(32),
      PUBLIC_API_URL: z.string().url().default('http://127.0.0.1:3002'),
      HOST: z.string().default('127.0.0.1'),
      PORT: z.coerce.number().int().min(1).max(65535).default(3002),
      LEASH_RUNTIME_URL: optional(z.string().url()),
      LEASH_RUNTIME_SECRET: optional(z.string().min(32)),
      LEASH_EXECUTOR_ADDRESS: optional(address),
      LEASH_BROADCASTER_ADDRESS: optional(address),
      LEASH_RECOVERY_ADDRESS: optional(address),
      LEASH_ENS_ISSUER_ADDRESS: optional(address),
      LEASH_ENS_WRITER_ADDRESS: optional(address),
      LEASH_RECEIPT_ADDRESS: optional(address),
      LEASH_RECEIPT_ORGANIZER: optional(address),
      LEASH_SEPOLIA_RPC_URL: optional(z.string().url()),
      // GitHub verification is enabled only when all three are set.
      LEASH_EXTERNAL_WORKER: optional(z.enum(['true', 'false'])),
      ONLEASH_ACTIONS_ENABLED: optional(z.enum(['true', 'false'])),
      GITHUB_LOGIN_WEB_ORIGIN: optional(
        z
          .string()
          .refine(isGithubWebOrigin, 'Expected an exact HTTPS origin or local loopback origin'),
      ),
      GITHUB_LOGIN_CLIENT_ID: optional(z.string().min(1)),
      GITHUB_LOGIN_CLIENT_SECRET: optional(z.string().min(1)),
      GITHUB_APP_ID: optional(z.string().regex(/^\d+$/)),
      GITHUB_APP_PRIVATE_KEY_FILE: optional(z.string().min(1)),
      GITHUB_APP_PRIVATE_KEY: optional(z.string().min(1)),
      LEASH_GITHUB_STATE_SECRET: optional(z.string().min(32)),
    })
    .refine(
      (value) =>
        Boolean(value.GITHUB_LOGIN_CLIENT_ID) === Boolean(value.GITHUB_LOGIN_CLIENT_SECRET),
      'Set both GitHub login credentials together',
    )
    .refine(
      (value) =>
        [
          value.GITHUB_APP_ID,
          value.GITHUB_APP_PRIVATE_KEY_FILE || value.GITHUB_APP_PRIVATE_KEY,
          value.LEASH_GITHUB_STATE_SECRET,
        ].filter(Boolean).length %
          3 ===
        0,
      'Set GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_FILE and LEASH_GITHUB_STATE_SECRET together',
    )
    .refine(
      (value) => Boolean(value.LEASH_SIGNING_KEY_FILE) !== Boolean(value.LEASH_SIGNING_KEY),
      'Set exactly one of LEASH_SIGNING_KEY_FILE or LEASH_SIGNING_KEY',
    )
    .refine(
      (value) => !(value.GITHUB_APP_PRIVATE_KEY_FILE && value.GITHUB_APP_PRIVATE_KEY),
      'Set only one GitHub private key source',
    )
    .parse(env);
  return {
    ...config,
    signingKey:
      config.LEASH_SIGNING_KEY ?? (await readFile(config.LEASH_SIGNING_KEY_FILE!, 'utf8')),
    githubPrivateKey: config.GITHUB_APP_PRIVATE_KEY_FILE
      ? await readFile(config.GITHUB_APP_PRIVATE_KEY_FILE, 'utf8')
      : config.GITHUB_APP_PRIVATE_KEY,
  };
}
