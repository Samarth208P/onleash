'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { notify } from '../../chrome';
import { reloadRequest } from './actions';
/** The request could not be loaded: say why and offer one way to try again. */
export function RequestControls({ token, message }: { token: string; message: string }) {
  const [busy, set] = useState(false),
    router = useRouter();
  async function resume() {
    set(true);
    try {
      const r = await reloadRequest(token);
      if (r.ok) router.refresh();
      else
        notify(
          r.status === 404
            ? 'This invitation is invalid or expired. Ask for a new invitation.'
            : r.message,
        );
    } catch {
      notify('Could not reach the onleash API. Try again.');
    } finally {
      set(false);
    }
  }
  return (
    <section className="card">
      <h2>Your request didn’t load</h2>
      <p role="alert">{message}</p>
      <div className="actions">
        <button className="btn black" disabled={busy} onClick={() => void resume()}>
          {busy ? 'Loading…' : 'Try again'}
        </button>
        <Link className="btn" href="/setup">
          Use another invitation
        </Link>
      </div>
    </section>
  );
}
