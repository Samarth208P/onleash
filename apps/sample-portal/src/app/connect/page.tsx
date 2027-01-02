import { cookies } from 'next/headers';
import Link from 'next/link';
import { z } from 'zod';
import { connectionConfig, connectionCookie, jobCookie, jobStartCookie } from './config';
import { ConnectDemo } from './view';
export const metadata = { referrer: 'no-referrer' as const };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const config = connectionConfig(),
    query = await searchParams;
  const jar = await cookies();
  let connectionId = '';
  try {
    connectionId = z
      .object({ connection_id: z.string().uuid() })
      .parse(JSON.parse(jar.get(connectionCookie)?.value ?? 'null')).connection_id;
  } catch {
    /* Expired or malformed connection cookies are signed out. */
  }
  return (
    <main className="portal">
      <header>
        onleash <span>Organization connection demo</span>
      </header>
      <h1>Bring your agent.</h1>
      <p>
        {config?.action === 'research:run'
          ? 'Connect a managed research agent, approve this repository, then start its research job.'
          : 'Connect an agent through onleash, then request access to this event’s protected resource.'}
      </p>
      {config?.action === 'website:read' ? (
        <>
          <a href="/connect/start">Connect an AI agent</a>
          {connectionId && (
            <a href={new URL('/platform/work', config.web).href}>Open agent workspace</a>
          )}
        </>
      ) : config ? (
        <ConnectDemo
          key={connectionId}
          connected={Boolean(connectionId)}
          callback={query.connected === '1'}
          failed={Boolean(query.error)}
          research={config.action === 'research:run'}
          resource={config.resource}
          initialJob={jar.get(jobCookie)?.value ?? ''}
          startFailed={Boolean(jar.get(jobStartCookie)?.value)}
        />
      ) : (
        <p role="status">
          Set the onleash event, role, resource, organization key and callback configuration to
          enable this integration. See the receiving portal README.
        </p>
      )}
      <Link href="/">Inspect qualification evidence</Link>
    </main>
  );
}
