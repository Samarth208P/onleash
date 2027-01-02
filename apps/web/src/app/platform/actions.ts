'use server';
import { cookies, headers } from 'next/headers';
import { apiFetch } from '../../lib/api-fetch';
import { z } from 'zod';
import { ownerCookie } from '../../lib/owner-session';
import { registrationNotice } from '../auth/destination';
import { isEvidencePath } from '../../features/agents/evidence-path';
import {
  organizationCredential,
  saveOrganizationSession,
  endOrganizationSession,
} from '../../lib/organization-session';

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/platform',
  maxAge: 3600,
};
type Reply =
  | { ok: true; data: unknown }
  | {
      ok: false;
      error: string;
      rateLimited?: boolean;
      registrationClosed?: boolean;
      conflict?: boolean;
      unconfirmed?: boolean;
      connectionRevoked?: boolean;
    };
async function call(
  path: string,
  method: 'GET' | 'POST',
  body?: unknown,
  token?: string,
  idempotencyKey?: string,
): Promise<Reply> {
  try {
    const response = await apiFetch('/v1/platform' + path, {
      method,
      signal: AbortSignal.timeout(path.endsWith('/github/verify') ? 25000 : 12000),
      headers: {
        ...(path === '/auth/verify'
          ? { 'user-agent': (await headers()).get('user-agent') ?? '' }
          : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // An older API or a proxy may return HTML for a missing context route.
    if (path === '/organization/context' && response.status === 404)
      return {
        ok: false,
        error:
          'The workspace service is unavailable. Ask the operator to check that the website and API are on matching releases.',
      };
    const data: unknown = await response.json();
    if (!response.ok) {
      const error = z
        .object({ error: z.object({ message: z.string(), code: z.string().optional() }) })
        .safeParse(data);
      const code = error.success ? error.data.error.code : undefined;
      if (response.status === 429) {
        const hint =
          code === 'busy'
            ? 'Wait for a pending job to finish before submitting another.'
            : code === 'limit_reached'
              ? 'The managed agent limit is reached. Use an existing agent.'
              : code === 'pending_limit'
                ? 'Review outstanding actions before submitting another.'
                : 'Too many requests. Wait a minute before trying again.';
        return { ok: false, rateLimited: true, error: hint };
      }
      if (response.status >= 500) {
        if (response.status === 503 && code === 'registration_closed')
          return {
            ok: false,
            registrationClosed: true,
            error: registrationNotice,
          };
        if (response.status === 503 && code === 'capacity_limited')
          return {
            ok: false,
            error:
              'New work is temporarily paused. Try again later. You can still review and revoke access.',
          };
        return {
          ok: false,
          unconfirmed: method === 'POST',
          error:
            method === 'GET'
              ? 'Service unavailable. Wait a moment and try again.'
              : 'Service unavailable. Refresh and check activity before trying again.',
        };
      }
      return {
        ok: false,
        conflict: response.status === 409,
        ...(path === '/connections' && response.status === 409 && code === 'connection_revoked'
          ? { connectionRevoked: true }
          : {}),
        error: error.success
          ? error.data.error.message
          : response.status === 404
            ? 'This part of onleash is unavailable right now. Try again later.'
            : 'This action could not be completed.',
      };
    }
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      unconfirmed: true,
      error:
        method === 'GET'
          ? 'onleash is unavailable right now. Wait a moment and try again.'
          : 'onleash is unavailable right now. Your change has not been confirmed. Check activity before trying again.',
    };
  }
}
function signInFailure(result: Extract<Reply, { ok: false }>, fallback: string): Reply {
  if (result.registrationClosed) return result;
  return {
    ...result,
    error: result.rateLimited
      ? 'Too many sign-in attempts. Wait a minute and try again.'
      : result.unconfirmed
        ? 'Sign-in service unavailable. Wait a moment and reload the page.'
        : fallback,
  };
}

export async function ownerChallenge(address: string) {
  const result = await call('/auth/challenge', 'POST', { address });
  return result.ok ? result : signInFailure(result, 'Could not start sign-in. Try again.');
}
export async function ownerSignIn(challenge_id: string, signature: string): Promise<Reply> {
  const result = await call('/auth/verify', 'POST', { challenge_id, signature });
  if (!result.ok) return signInFailure(result, 'Sign-in verification failed. Try again.');
  const parsed = z
    .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), owner: z.string() })
    .safeParse(result.data);
  if (!parsed.success) return { ok: false, error: 'Unexpected sign-in response.' };
  (await cookies()).set(ownerCookie, parsed.data.token, cookieOptions);
  return { ok: true, data: { owner: parsed.data.owner } };
}
export async function organizationSignIn(key: string): Promise<Reply> {
  if (!/^leash_[A-Za-z0-9_-]{43}$/.test(key))
    return { ok: false, error: 'Enter a valid organization API key.' };
  // Exchange the long-lived key once for a one-hour session; only the session reaches the cookie.
  const session = await call('/organization/session', 'POST', {}, key);
  if (!session.ok) return session;
  const parsed = z
    .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
    .safeParse(session.data);
  if (!parsed.success) return { ok: false, error: 'Unexpected sign-in response.' };
  await saveOrganizationSession(parsed.data.token);
  // The subsequent snapshot loads events with the verified workspace context.
  return { ok: true, data: null };
}
export async function platformSignOut(audience: 'owner' | 'organization') {
  if (audience !== 'owner' && audience !== 'organization') return;
  if (audience === 'organization') return endOrganizationSession();
  const jar = await cookies();
  const token = jar.get(ownerCookie)?.value;
  if (token) await call('/auth/logout', 'POST', {}, token);
  jar.set(ownerCookie, '', { ...cookieOptions, maxAge: 0 });
}
export async function websiteAction(
  area: 'manage' | 'mine' | 'consent',
  payload: unknown,
): Promise<Reply> {
  if (!['manage', 'mine', 'consent'].includes(area))
    return { ok: false, error: 'Invalid website action.' };
  const token =
    area === 'manage' ? await organizationCredential() : (await cookies()).get(ownerCookie)?.value;
  if (!token) return { ok: false, error: 'Sign in to continue.' };
  return call('/websites/' + area, 'POST', payload, token);
}
export async function platformRead(
  path: string,
  audience: 'owner' | 'organization' | 'public',
): Promise<Reply> {
  if (typeof path !== 'string' || !['owner', 'organization', 'public'].includes(audience))
    return { ok: false, error: 'Invalid platform request.' };
  const permitted =
    audience === 'owner'
      ? /^\/(me|actions(\?((status=pending|history=all)(&cursor=[01]_[a-f0-9-]{36})?|ids=[a-f0-9-]{36}(,[a-f0-9-]{36}){0,19}))?|agents|organizations(\/[0-9a-f-]{36}\/team(\?cursor=[0-9a-f-]{36})?)?|owner\/(connections|activity|jobs|action-reviews(\?(summary=true|closed=true(&cursor=[0-9a-f-]{36})?|cursor=[0-9a-f-]{36}))?))$/
      : audience === 'organization'
        ? /^\/(events|organization\/(connections|activity))$/
        : /^(\/capabilities|\/(events|connect-sessions)\/[0-9a-f-]{36})$/;
  if (!permitted.test(path) && !(audience === 'owner' && isEvidencePath(path)))
    return { ok: false, error: 'Invalid platform request.' };
  const token =
    audience === 'public'
      ? undefined
      : audience === 'owner'
        ? (await cookies()).get(ownerCookie)?.value
        : await organizationCredential();
  const first = await call(path, 'GET', undefined, token);
  if (
    !first.ok ||
    !/^\/(agents|events|(owner|organization)\/(connections|activity|jobs))$/.test(path)
  )
    return first;
  const list = z.object({
    items: z.array(z.unknown()),
    next_cursor: z.string().uuid().nullable().optional(),
  });
  const seen = new Set<string>();
  const items: unknown[] = [];
  let data = first.data;
  for (;;) {
    const page = list.safeParse(data);
    if (!page.success) return { ok: false, error: 'Unable to read the complete list.' };
    items.push(...page.data.items);
    const cursor = page.data.next_cursor;
    if (!cursor) return { ok: true, data: { items } };
    if (seen.has(cursor)) return { ok: false, error: 'List changed. Refresh to try again.' };
    seen.add(cursor);
    const result = await call(path + '?cursor=' + cursor, 'GET', undefined, token);
    if (!result.ok) return result;
    data = result.data;
  }
}
/** Agents and their connections, read side by side. Separate actions would queue one after another. */
export async function ownerOverview() {
  const [agents, connections] = await Promise.all([
    platformRead('/agents', 'owner'),
    platformRead('/owner/connections', 'owner'),
  ]);
  return { agents, connections };
}
const count = z.number().int().nonnegative();
const subscription = z.enum(['off', 'on', 'changed']);
const workspaceSchema = z.object({
  custom_role: z
    .object({
      name: z.string(),
      manage_events: z.boolean(),
      read_activity: z.boolean(),
      revoke_connections: z.boolean(),
    })
    .optional(),
  notifications: z
    .object({
      target: z.object({ host: z.string(), version: z.string() }).nullable(),
      executions: subscription,
      comments: subscription,
    })
    .optional(),
  trends_available: z.boolean().optional(),
  usage: z
    .object({
      executions: count,
      comments: count,
      suspended: z.boolean().optional(),
      remaining_executions: count,
      remaining_comments: count,
      resets_at: z.string().datetime(),
      members: count,
      agents: count,
      installations: count,
      limits: z.object({
        dailyExecutions: count,
        dailyComments: count,
        members: count,
        connectedAgents: count,
        installations: count,
        outstandingProposals: count,
      }),
    })
    .optional(),
  organization_id: z.string().uuid(),
  name: z.string(),
  role: z.enum(['owner', 'admin', 'member', 'integration']),
});

const usageTrendsSchema = z.object({
  organization_id: z.string().uuid(),
  days: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        partial: z.boolean(),
        reads: count,
        comments: count,
        research: count,
      }),
    )
    .min(1)
    .max(7),
});

export async function loadUsageTrends(expectedWorkspace: string) {
  const token = await organizationCredential();
  if (!token) throw Error('Workspace session expired');
  const result = await call('/organization/usage-trends', 'GET', undefined, token);
  if (!result.ok) throw Error('Usage unavailable');
  const { organization_id, days } = usageTrendsSchema.parse(result.data);
  // A session switch in another tab must never relabel a different workspace's data.
  if (organization_id !== expectedWorkspace) throw Error('Workspace changed');
  return days;
}

// The switcher needs only the verified session ID, never a local selection hint.
export async function activeWorkspaceId() {
  const token = await organizationCredential();
  if (!token) return null;
  const context = await call('/organization/context', 'GET', undefined, token);
  if (!context.ok) return null;
  const parsed = workspaceSchema.safeParse(context.data);
  return parsed.success ? parsed.data.organization_id : null;
}

// Read one request's cookies for the whole snapshot, even if another tab switches workspace.
export async function workspaceSnapshot() {
  const token = await organizationCredential();
  // Not being signed in is the normal first visit, not a failure to report.
  if (!token) return { ok: false as const, signedOut: true as const, error: '' };
  const context = await call('/organization/context', 'GET', undefined, token);
  if (!context.ok) return context;
  const parsed = workspaceSchema.safeParse(context.data);
  if (!parsed.success) return { ok: false as const, error: 'Unable to verify the workspace.' };
  const member = parsed.data.role === 'member' && !parsed.data.custom_role?.read_activity;
  const empty = { ok: true as const, data: { items: [] } };
  const [events, connections, activity] = await Promise.all([
    platformRead('/events', 'organization'),
    member ? empty : platformRead('/organization/connections', 'organization'),
    member ? empty : platformRead('/organization/activity', 'organization'),
  ]);
  if (!events.ok) return events;
  if (!connections.ok) return connections;
  if (!activity.ok) return activity;
  return { ok: true as const, workspace: parsed.data, events, connections, activity };
}

export async function platformWrite(
  path: string,
  audience: 'owner' | 'organization',
  body: unknown = {},
  idempotencyKey?: string,
  expectedWorkspace?: string,
): Promise<Reply> {
  if (typeof path !== 'string' || !['owner', 'organization'].includes(audience))
    return { ok: false, error: 'Invalid platform action.' };
  const permitted =
    audience === 'owner'
      ? /^\/(organizations(\/[0-9a-f-]{36}\/(key|team|transfer|settings|github\/(callback|verify|review|activate)))?|agents(\/managed|\/challenge|\/[0-9a-f-]{36}\/(disable|pause|resume|keys\/(challenge|rotate|managed)))?|owner\/pause|owner\/action-reviews\/[0-9a-f-]{36}|actions\/[0-9a-f-]{36}\/decision|connections|owner\/jobs\/[0-9a-f-]{36}\/cancel|owner\/connections\/[0-9a-f-]{36}\/(revoke|limit|token|mcp-pair))$/
      : /^\/(events(\/[0-9a-f-]{36}\/close)?|organization\/notifications|organization\/connections\/[0-9a-f-]{36}\/revoke)$/;
  if (!permitted.test(path)) return { ok: false, error: 'Invalid platform action.' };
  if (idempotencyKey && !/^[A-Za-z0-9_.:-]{8,128}$/.test(idempotencyKey))
    return { ok: false, error: 'Invalid operation identifier.' };
  const token =
    audience === 'owner'
      ? (await cookies()).get(ownerCookie)?.value
      : await organizationCredential();
  if (path === '/events') {
    const current = await call('/organization/context', 'GET', undefined, token);
    if (!current.ok) return current;
    const parsed = workspaceSchema.safeParse(current.data);
    if (!parsed.success || parsed.data.organization_id !== expectedWorkspace)
      return { ok: false, error: 'Workspace changed. Refresh before creating an event.' };
  }
  return call(path, 'POST', body, token, idempotencyKey);
}

export async function startGithubSetup(id: string) {
  const failure = {
    ok: false as const,
    error: 'Unable to start GitHub setup. Refresh your workspace and try again.',
  };
  if (!z.string().uuid().safeParse(id).success) return failure;
  const result = await call(
    '/organizations/' + id + '/github/setup',
    'POST',
    {},
    (await cookies()).get(ownerCookie)?.value,
  );
  if (!result.ok) return result;
  const data = z.object({ url: z.string() }).safeParse(result.data);
  if (!data.success) return failure;
  const match =
    /^https:\/\/github\.com\/apps\/[a-zA-Z0-9][a-zA-Z0-9-]{0,99}\/installations\/new\?state=([a-f0-9-]{36})\.[A-Za-z0-9_-]{43}$/.exec(
      data.data.url,
    );
  if (!match || match[1] !== id) return failure;
  return { ok: true as const, url: data.data.url };
}

export async function openOwnedOrganization(id: string): Promise<Reply> {
  if (!z.string().uuid().safeParse(id).success)
    return { ok: false, error: 'Invalid organization.' };
  const result = await call(
    `/organizations/${id}/session`,
    'POST',
    {},
    (await cookies()).get(ownerCookie)?.value,
  );
  if (!result.ok) return result;
  const parsed = z
    .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
    .safeParse(result.data);
  if (!parsed.success) return { ok: false, error: 'Unexpected organization response.' };
  await saveOrganizationSession(parsed.data.token);
  return { ok: true, data: { organization_id: id } };
}
