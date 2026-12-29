import { hasOwnerCookie } from '../../lib/owner-session';
import { PlatformWorkspace } from './workspace';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Agent platform' };
export default async function Page() {
  return (
    <PlatformWorkspace
      signedIn={await hasOwnerCookie()}
      apiOrigin={process.env.LEASH_API_URL || 'http://127.0.0.1:3002'}
    />
  );
}
