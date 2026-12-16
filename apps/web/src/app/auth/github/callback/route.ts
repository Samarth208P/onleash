import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, flowCookie, flowOptions, saveSession } from '../../client';
export async function GET(request: Request) {
  const jar = await cookies();
  const [state, verifier, invite] = jar.get(flowCookie)?.value.split('.') ?? [];
  const params = new URL(request.url).searchParams;
  const code = params.get('code');
  let ok = false;
  if (state && verifier && state === params.get('state')) {
    jar.set(flowCookie, '', { ...flowOptions, maxAge: 0 });
    if (code) {
      try {
        await saveSession(await api('github/verify', { state, verifier, code }, false));
        ok = true;
      } catch {
        /* Never forward OAuth credentials or reasons in query parameters. */
      }
    }
  }
  const destination =
    invite && /^(session|event)=[a-f0-9-]{36}$/i.test(invite)
      ? '/platform/connect?' + invite
      : '/platform';
  redirect(ok ? destination : '/platform?signin=failed');
}
