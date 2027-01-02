import { z } from 'zod';
import type { CheckOutcome } from './index.js';

const label = z.string().trim().min(1).max(120);
export const platformUrl = z
  .string()
  .url()
  .max(2048)
  .refine((value) => {
    const u = new URL(value);
    return (
      !u.username &&
      !u.password &&
      !u.hash &&
      !u.search &&
      (u.protocol === 'https:' ||
        (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))
    );
  }, 'Use HTTPS without credentials, query or fragment (loopback HTTP is allowed locally)');
export const permissionSchema = z.string().regex(/^[a-z][a-z0-9_.-]{0,63}:[a-z][a-z0-9_.-]{0,63}$/);
export const decisionFileSize = 20000;
const decisionBounds = z
  .object({ from: z.string().datetime(), to: z.string().datetime() })
  .strict();
const chronological = (v: z.infer<typeof decisionBounds>) => Date.parse(v.to) > Date.parse(v.from);
export const decisionInterval = decisionBounds.refine(chronological);
export const decisionPage = decisionBounds
  .extend({ cursor: z.string().uuid().optional() })
  .refine(chronological);
export const metricsInterval = z.union([
  z.object({ days: z.enum(['7', '30']).default('30') }).strict(),
  decisionInterval,
]);
export function isResearchResource(value: string) {
  return (
    /^github:[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(value) &&
    value
      .slice(7)
      .split('/')
      .every((part) => part !== '.' && part !== '..')
  );
}
export const platformAgentInput = z
  .object({
    name: label,
    description: z.string().trim().max(1000).default(''),
    endpoint: platformUrl,
    public_key: z.string().min(40).max(2048),
  })
  .strict();
export const eventInput = z
  .object({
    name: label,
    description: z.string().trim().min(1).max(2000),
    kind: z.enum(['hackathon', 'task', 'event']),
    resource: z.string().trim().min(1).max(512),
    expires_at: z.string().datetime({ offset: true }),
    redirect_uri: platformUrl.optional(),
    roles: z
      .array(
        z
          .object({
            name: label,
            permissions: z
              .array(permissionSchema)
              .min(1)
              .max(20)
              .refine((a) => new Set(a).size === a.length),
            max_calls: z.number().int().min(1).max(1000000),
          })
          .strict(),
      )
      .min(1)
      .max(12)
      .refine((a) => new Set(a.map((r) => r.name)).size === a.length),
  })
  .strict()
  .refine(
    (value) =>
      !value.roles.some((role) => role.permissions.includes('research:run')) ||
      isResearchResource(value.resource),
    'Research execution requires a github:owner/repository resource',
  );
export type PlatformAgentInput = z.infer<typeof platformAgentInput>;
export type PlatformEventInput = z.infer<typeof eventInput>;
export interface PlatformAgent extends PlatformAgentInput {
  id: string;
  created_at: string;
  disabled_at: string | null;
  managed?: boolean;
}

export const managedAgentInput = z
  .object({
    name: label,
    description: z.string().trim().max(1000).default(''),
  })
  .strict();
export const organizationInput = z.object({ name: label }).strict();
export interface PlatformCapabilities {
  /** Owner OAuth configuration is independent of the repository installation. */
  github_login?: boolean;
  capacity?: 'unmeasured' | 'normal' | 'review' | 'reduced' | 'limited';
  organization_signup: boolean;
  managed_agents: boolean;
  research_jobs: boolean;
  /** Configuration presence only; never live qualification evidence. */
  qualification: { github: boolean; runtime: boolean; chain_reads: boolean };
}
export interface PlatformJob {
  id: string;
  connection_id: string;
  agent_id: string;
  repo: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  created_at: string;
  updated_at: string;
  result: CheckOutcome | null;
  error: string | null;
}
export interface PlatformEvent extends PlatformEventInput {
  id: string;
  organization_id: string;
  organization_name: string;
  closed_at: string | null;
}
export interface PlatformConnection {
  github_bound?: boolean | null;
  agent_endpoint: string;
  agent_public_key: string;
  id: string;
  agent_id: string;
  agent_name: string;
  event_id: string;
  event_name: string;
  organization_id: string;
  organization_name: string;
  role: string;
  permissions: string[];
  resource: string;
  max_calls: number;
  used_calls: number;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  active: boolean;
}
export interface PlatformDecision {
  id: string;
  connection_id: string;
  action: string;
  resource: string;
  allowed: boolean;
  reason: string;
  created_at: string;
}
