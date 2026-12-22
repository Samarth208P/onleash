'use server';
import { destinationTag, signInDestination } from './destination';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { api, flowCookie, flowOptions, saveSession } from './client';
export async function github(link: boolean, form?: FormData) {
  const destination = link ? 'settings' : destinationTag(form?.get('invite'));
  let target = signInDestination(destination, 'unavailable');
  try {
    const flow = z
      .object({
        state: z.string().uuid(),
        verifier: z.string().length(43),
        url: z.string().startsWith('https://github.com/login/oauth/authorize?'),
      })
      .parse(await api('github/start', { link }, link));
    (await cookies()).set(
      flowCookie,
      [flow.state, flow.verifier, destination].join('.'),
      flowOptions,
    );
    target = flow.url;
  } catch {
    /* Keep provider errors out of the redirect. */
  }
  redirect(target);
}
export async function profileExport(account: string) {
  const id = z.string().uuid().parse(account);
  const time = z.string().datetime({ offset: true });
  const profile = z.object({
    version: z.literal(1),
    account_id: z.literal(id),
    created_at: time,
    exported_at: time,
    identities: z.array(
      z.object({
        provider: z.enum(['github', 'wallet']),
        provider_id: z.string(),
        linked_at: time,
      }),
    ),
    workspaces: z.array(
      z.object({
        organization_id: z.string().uuid(),
        name: z.string(),
        role: z.enum(['owner', 'admin', 'member']),
        joined_at: time,
        archived_at: time.nullable(),
      }),
    ),
    agents: z.array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        description: z.string(),
        created_at: time,
        disabled_at: time.nullable(),
      }),
    ),
  });
  return profile.parse(await api('profile-export', { expected_account: id }));
}

export async function sessions() {
  const schema = z.object({
    next_cursor: z.string().uuid().nullable().optional(),
    items: z.array(
      z.object({
        id: z.string().uuid(),
        created_at: z.string(),
        expires_at: z.string(),
        current_session: z.boolean(),
        device_label: z.string(),
      }),
    ),
  });
  const page = schema.parse(await api('sessions'));
  const seen = new Set<string>();
  while (page.next_cursor) {
    if (seen.has(page.next_cursor)) throw Error('Unable to load all sessions');
    seen.add(page.next_cursor);
    const next = schema.parse(await api('sessions?cursor=' + page.next_cursor));
    page.items.push(...next.items);
    page.next_cursor = next.next_cursor;
  }
  return page.items;
}
export async function revokeSession(id: string) {
  await api('sessions/revoke', { id: z.string().uuid().parse(id) });
}
export async function deleteAccount(account: string) {
  const id = z.string().uuid().parse(account);
  z.object({ ok: z.literal(true) }).parse(
    await api('delete-account', { expected_account: id, confirm: true }),
  );
  await clearOwnerCookie();
}
export async function revokeAll() {
  await api('sessions/revoke-all', {});
  await clearOwnerCookie();
}
export async function disableLostMethod(lost: string, expectedAccount: string) {
  await api('recovery', {
    lost: z.enum(['wallet', 'github']).parse(lost),
    expected_account: z.string().uuid().parse(expectedAccount),
  });
  await clearOwnerCookie();
}
async function clearOwnerCookie() {
  (await cookies()).set('leash-platform-owner', '', {
    path: '/platform',
    maxAge: 0,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  });
}
export async function revokeOthers() {
  await api('sessions/revoke', {});
}
export async function walletLink(address: string) {
  return z
    .object({ challenge_id: z.string().uuid(), message: z.string() })
    .parse(await api('challenge', { address, link: true }));
}
export async function verifyLink(challenge_id: string, signature: string) {
  await saveSession(await api('verify', { challenge_id, signature }));
}

export async function beginPasskey(mode: 'enroll' | 'login') {
  const op = z.enum(['enroll', 'login']).parse(mode);
  return z
    .object({ id: z.string().uuid(), options: z.unknown() })
    .parse(await api('passkeys/' + op + '/start', {}, op === 'enroll'));
}
export async function finishPasskey(mode: 'enroll' | 'login', id: string, response: unknown) {
  const op = z.enum(['enroll', 'login']).parse(mode);
  const result = await api('passkeys/' + op + '/finish', { id, response }, op === 'enroll');
  if (op === 'login') await saveSession(result);
}
export async function managePasskeys(remove?: string) {
  if (remove) await api('passkeys/remove', { credential_id: remove });
  return z
    .object({ items: z.array(z.object({ credential_id: z.string(), created_at: z.string() })) })
    .parse(await api('passkeys/list', {}));
}
