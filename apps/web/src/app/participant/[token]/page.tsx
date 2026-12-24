import { Rise } from '../../rise';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getParticipant } from '@/lib/participant/client';
import { callbackStatuses, githubInstallConfig } from '@/lib/participant/github';
import { ExpiredLinkWithdrawal } from './withdrawal';
import { RequestControls } from './offline';
import { ParticipantFlow } from './flow';
import { Info } from '../../chrome';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Agent setup',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};
export default async function ParticipantPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ github?: string }>;
}) {
  const { token } = await params;
  const { github } = await searchParams;
  const githubReturn = callbackStatuses.find((status) => status === github);
  const r = await getParticipant(token);
  return (
    <main className="work participant">
      <section className="band">
        <span className="chip">Participant setup</span>
        <h1>
          <Rise>
            {!r.ok && r.status === 404 ? 'This link doesn’t work.' : 'Review your setup request.'}
          </Rise>
        </h1>
        <p className="intro">
          {r.ok
            ? r.data.reference
            : r.status === 404
              ? 'The invitation is invalid or expired.'
              : 'Review access before connecting your agent.'}
        </p>
        {r.ok && (
          <>
            <div className="kv">
              <span>Repository</span>
              <span>{r.data.resource_scope.repo}</span>
            </div>
            <div className="kv">
              <span>Requested access</span>
              <span>
                {r.data.resource_scope.permissions.join(', ')}{' '}
                <Info label="About requested access">
                  Your wallet signature applies to the exact consent statement below.
                </Info>
              </span>
            </div>
          </>
        )}
      </section>
      {r.ok ? (
        <ParticipantFlow
          token={token}
          view={r.data}
          githubReady={githubInstallConfig() !== null}
          githubReturn={githubReturn}
        />
      ) : (
        <>
          {r.status === 404 ? (
            <section className="card">
              <h2>Get a new link</h2>
              <p>
                Setup links last at most one hour. Ask the organizer who invited you for a new one,
                then open it here.
              </p>
              <div className="actions">
                <Link className="btn black" href="/setup">
                  Use another invitation
                </Link>
              </div>
            </section>
          ) : (
            <RequestControls token={token} message={r.message} />
          )}
          {r.status === 404 && <ExpiredLinkWithdrawal token={token} />}
        </>
      )}
    </main>
  );
}
