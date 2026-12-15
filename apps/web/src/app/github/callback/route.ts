import { getParticipant, postGithubInstalled } from '@/lib/participant/client';
import { githubInstallConfig, handleGithubCallback } from '@/lib/participant/github';

export const dynamic = 'force-dynamic';

/** GitHub redirects here after the participant installs and authorizes the onleash GitHub App. */
export function GET(request: Request) {
  return handleGithubCallback(request, {
    config: githubInstallConfig(),
    submit: postGithubInstalled,
    participant: getParticipant,
    secure: process.env.NODE_ENV === 'production',
  });
}
