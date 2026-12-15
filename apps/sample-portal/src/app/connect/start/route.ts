import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { connectionConfig, cookieOptions, pendingCookie, platformFetch } from '../config';
export async function GET(request: Request) {
  const config = connectionConfig();
  if (!config)
    return new Response('Configure the onleash event connection before starting.', { status: 503 });
  const verifier = randomBytes(32).toString('base64url'),
    state = randomBytes(32).toString('base64url');
  const auto_run =
    new URL(request.url).searchParams.get('run') === '1' &&
    config.action === 'research:run' &&
    /^github:[\w.-]+\/[\w.-]+$/.test(config.resource);
  try {
    const redirect_uri = new URL('/connect/callback', config.portal).href;
    const result = await platformFetch(config, '/connect-sessions', {
      event_id: config.event,
      role: config.role,
      redirect_uri,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    if (!result.ok) throw Error();
    const { id } = z.object({ id: z.string().uuid() }).parse(await result.json());
    (await cookies()).set(pendingCookie, JSON.stringify({ verifier, state, auto_run }), {
      ...cookieOptions,
      maxAge: 600,
    });
    const target = new URL('/platform/connect', config.web);
    target.searchParams.set('session', id);
    return NextResponse.redirect(target, {
      headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    });
  } catch {
    return new Response(
      'Could not start the connection. Check event rules, callback and API availability.',
      { status: 503 },
    );
  }
}
