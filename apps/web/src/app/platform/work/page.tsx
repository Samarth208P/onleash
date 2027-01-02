import Link from 'next/link';
import { hasOwnerCookie } from '../../../lib/owner-session';
import { WebsiteDesk } from '../website-desk';
export default async function Work() {
  return (
    <main className="platform">
      <Link href="/platform">← Agent workspace</Link>
      <h1>Website jobs</h1>
      {(await hasOwnerCookie()) ? (
        <WebsiteDesk api={process.env.LEASH_API_URL || 'http://127.0.0.1:3002'} />
      ) : (
        <p>
          <Link href="/platform">Sign in</Link> and return here to connect your agent.
        </p>
      )}
    </main>
  );
}
