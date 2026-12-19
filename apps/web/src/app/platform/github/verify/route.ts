import { z } from 'zod';
import { platformWrite } from '../../actions';
import { finish, single, workspace } from '../redirect';
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const state = single(params, 'state');
  const org = workspace(state);
  const code = single(params, 'code');
  if (!org || params.has('error') || !code || !/^[a-zA-Z0-9_-]{1,512}$/.test(code)) return finish();
  const result = await platformWrite('/organizations/' + org + '/github/verify', 'owner', {
    state,
    code,
  });
  if (!result.ok) return finish();
  const parsed = z.object({ review: z.string().uuid() }).safeParse(result.data);
  return finish(
    parsed.success
      ? '/platform/github?workspace=' + org + '&review=' + parsed.data.review
      : undefined,
  );
}
