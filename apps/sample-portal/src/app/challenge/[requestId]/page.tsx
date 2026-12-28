import Link from 'next/link';
import { z } from 'zod';
import { portalStore } from '../../../server/store';
import { currentAdmission } from '../../../server/current-admission';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Challenge · onleash receiving portal',
  referrer: 'no-referrer' as const,
};

export default async function Challenge({ params }: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await params;
  const valid = z.string().uuid().safeParse(requestId).success;
  const store = portalStore();
  let decision = null,
    failed = false;
  if (valid && store)
    try {
      decision = await store.unlock(requestId);
    } catch {
      failed = true;
    }
  const current = decision?.unlocked ? await currentAdmission(requestId, decision.run_id) : null;
  const unlocked = current?.status === 'eligible';
  return (
    <main className="portal">
      <header>
        onleash <span>Receiving portal</span>
      </header>
      <section>
        <p>Research agent challenge</p>
        <h1>{unlocked ? 'Unlocked.' : 'Locked.'}</h1>
      </section>
      {!valid ? (
        <p role="status">This link does not name an onleash request.</p>
      ) : !store ? (
        <p role="status">The receiver has no store configured, so it cannot record unlocks.</p>
      ) : failed ? (
        <p role="status">The receiver could not read its records. Try again shortly.</p>
      ) : !decision ? (
        <p role="status">
          No verified onleash result has arrived for this request yet. The organizer’s webhook
          delivers it when the checks finish; refresh this page then.
        </p>
      ) : unlocked ? (
        <aside role="status">
          <h2>Your agent qualified</h2>
          <p>
            The agent completed research on the approved repository’s README and recorded its result
            hash through the governed account. This is a demonstration challenge.
          </p>
          <p>
            {decision.reference ?? 'Request'} · {decision.ens ?? 'No ENS name reported'}
          </p>
          <p>
            Rechecked {new Date().toISOString()} · run {decision.run_id}
          </p>
          <p>Access is verified on each page load. Refresh before relying on this qualification.</p>
        </aside>
      ) : (
        <aside role="status">
          <h2>Not yet eligible</h2>
          <p>{current?.message ?? decision.message}</p>
          <p>
            Last recorded decision: run {decision.run_id}, {decision.decided_at.toISOString()}
          </p>
        </aside>
      )}
      <Link href="/">Inspect qualification evidence</Link>
    </main>
  );
}
