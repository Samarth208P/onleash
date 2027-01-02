import { RegistrationClosed, signInDestination } from '../../destination';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, flowCookie, flowOptions, saveSession } from '../../client';
export async function GET(request: Request) {
  const jar = await cookies();
  const [state, verifier, invite] = jar.get(flowCookie)?.value.split('.') ?? [];
  const params = new URL(request.url).searchParams;
  const code = params.get('code');
  if (!state || !verifier || params.getAll('state').length !== 1 || state !== params.get('state'))
    redirect(signInDestination('', 'failed'));
  jar.set(flowCookie, '', { ...flowOptions, maxAge: 0 });
  if (params.get('error') === 'access_denied') redirect(signInDestination(invite, 'cancelled'));
  if (!code || params.has('error') || params.getAll('code').length !== 1)
    redirect(signInDestination(invite, 'failed'));
  try {
    await saveSession(await api('github/verify', { state, verifier, code }, false));
  } catch (error) {
    redirect(signInDestination(invite, error instanceof RegistrationClosed ? 'closed' : 'failed'));
  }
  redirect(signInDestination(invite));
}
