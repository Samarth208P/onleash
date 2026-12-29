import { hasOwnerCookie } from '../../../lib/owner-session';
import { ConnectionPage } from '../workspace';
export const metadata = { title: 'Connect your agent' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ event?: string; session?: string }>;
}) {
  const query = await searchParams;
  return (
    <ConnectionPage
      signedIn={await hasOwnerCookie()}
      eventId={query.event ?? ''}
      sessionId={query.session ?? ''}
    />
  );
}
