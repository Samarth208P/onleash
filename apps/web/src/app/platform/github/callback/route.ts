import { platformWrite } from '../../actions';
import { authorizeUrl, finish, single, workspace } from '../redirect';

export async function GET(request: Request) {
  const { searchParams: params, origin } = new URL(request.url);
  const state = single(params, 'state');
  const org = workspace(state);
  const raw = single(params, 'installation_id');
  const installation_id = Number(raw);
  if (
    !org ||
    params.has('error') ||
    !/^[1-9]\d*$/.test(raw ?? '') ||
    !Number.isSafeInteger(installation_id)
  )
    return finish();
  const result = await platformWrite('/organizations/' + org + '/github/callback', 'owner', {
    state,
    installation_id,
  });
  if (!result.ok) return finish();
  const data = result.data as { status?: string; url?: unknown } | null;
  if (data?.status === 'pending_verification') return finish('/platform/github?result=pending');
  return finish(data?.status === 'authorize' ? authorizeUrl(data.url, org, origin) : undefined);
}
