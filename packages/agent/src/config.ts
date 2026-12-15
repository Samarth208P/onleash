import { z } from 'zod';
import type { RuntimeOptions } from './server.js';

/** Never surface validation input or secret values to a client or startup log. */
export function loadRuntimeConfig(env = process.env): RuntimeOptions {
  const config = z
    .object({
      LEASH_RUNTIME_URL: z.string().url(),
      LEASH_RUNTIME_SECRET: z.string().min(32),
      LEASH_AGENT_SEED: z.string().min(32),
    })
    .parse(env);
  return {
    origin: config.LEASH_RUNTIME_URL,
    secret: config.LEASH_RUNTIME_SECRET,
    seed: config.LEASH_AGENT_SEED,
  };
}
