'use client';
import { useEffect, useState } from 'react';
import { Effect, State } from './status';
import { platformWrite } from '../../app/platform/actions';
import { rotationPayload, type Challenge } from './owner';

type Controls = { refresh: () => Promise<void> };
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Request interrupted. Refresh to confirm the result.';

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = window.setTimeout(() => setState('idle'), 1500);
    return () => window.clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className="btn small"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState('copied');
        } catch {
          setState('failed');
        }
      }}
    >
      {state === 'copied' ? (
        <State tone="ok">✓ Copied</State>
      ) : state === 'failed' ? (
        'Copy failed'
      ) : (
        label
      )}
    </button>
  );
}
export function EmergencyPause({ refresh }: Controls) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function pause() {
    setBusy(true);
    setError('');
    setDone(false);
    try {
      const result = await platformWrite('/owner/pause', 'owner');
      if (!result.ok) throw Error(result.error);
      setDone(true);
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button
        type="button"
        className="btn small danger"
        disabled={busy}
        onClick={() => void pause()}
      >
        {busy ? <State tone="busy">Pausing agents…</State> : error ? 'Retry' : 'Pause all agents'}
      </button>
      {error && <p role="alert">{error}</p>}
      {done && <p role="status">Pause applied. Resume agents individually.</p>}
    </div>
  );
}
export function Rotation({ id, name, refresh }: Controls & { id: string; name: string }) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  return (
    <details className="owner-record">
      <summary>Rotate signing key</summary>
      <Effect target={name}>
        Replaces the key and revokes all connections. Past proofs remain.
      </Effect>
      <form
        key={challenge?.challenge_id ?? 'start'}
        className="platform-form"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          setDone(false);
          try {
            const form = event.currentTarget;
            const body = rotationPayload(new FormData(form), challenge, Date.now());
            const result = await platformWrite(
              '/agents/' + id + '/keys/' + (challenge ? 'rotate' : 'challenge'),
              'owner',
              body,
            );
            if (!result.ok) throw Error(result.error);
            if (!challenge) {
              setChallenge(result.data as Challenge);
              return;
            }
            form.reset();
            setChallenge(null);
            setDone(true);
            await refresh();
          } catch (e) {
            setError(message(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {!challenge ? (
          <>
            <label>
              Replacement Ed25519 public key
              <textarea
                name="public_key"
                required
                autoComplete="off"
                placeholder="-----BEGIN PUBLIC KEY-----"
              />
            </label>
            <small>Keep both private keys in your runtime.</small>
          </>
        ) : (
          <>
            <p>
              Sign this exact UTF-8 message with both keys before{' '}
              {new Date(challenge.expires_at).toLocaleString()}. Paste each signature in unpadded
              base64url.
            </p>
            <details>
              <summary>Signing challenge</summary>
              <pre className="platform-code">{challenge.message}</pre>
            </details>
            <label>
              Current key signature
              <textarea name="previous_signature" required autoComplete="off" />
            </label>
            <label>
              Replacement key signature
              <textarea name="signature" required autoComplete="off" />
            </label>
            <button
              disabled={busy}
              type="button"
              onClick={() => {
                setChallenge(null);
                setError('');
              }}
            >
              Start again
            </button>
          </>
        )}
        <button disabled={busy} type="submit" className="solid">
          {busy ? 'Checking…' : challenge ? 'Rotate key' : 'Create rotation challenge'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {done && <p role="status">Signing key rotated. Reconnect the apps you want to keep.</p>}
    </details>
  );
}
export function PairCode({ id }: { id: string }) {
  const [pair, setPair] = useState<{ code: string; expires_at: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!pair) return;
    const timer = setTimeout(
      () => {
        setPair(null);
        setError('The pairing window closed. If pairing failed, request another code.');
      },
      Math.min(60000, Date.parse(pair.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [pair]);
  async function issue() {
    setBusy(true);
    setError('');
    try {
      const result = await platformWrite('/owner/connections/' + id + '/mcp-pair', 'owner');
      if (!result.ok) throw Error(result.error);
      setPair(result.data as { code: string; expires_at: string });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="platform-note">
      {pair ? (
        <>
          <p role="status">
            Single use · Expires {new Date(pair.expires_at).toLocaleTimeString()}. Keep private.
          </p>
          <pre className="platform-code">{pair.code}</pre>
          <div className="platform-actions">
            <CopyButton value={pair.code} label="Copy code" />
            <button type="button" className="btn small" onClick={() => setPair(null)}>
              Hide code
            </button>
          </div>
        </>
      ) : (
        <button className="btn small" disabled={busy} onClick={() => void issue()}>
          {busy ? 'Generating…' : error ? 'Retry' : 'Get MCP code'}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function PairingGuide() {
  return (
    <details className="platform-panel owner-pairing">
      <summary>Pair local MCP</summary>
      <ol>
        <li>
          <strong>Review</strong> the invitation, scope and call limit.
        </li>
        <li>
          <strong>Pair</strong> via Manage access → Pair MCP.
        </li>
        <li>
          <strong>Approve</strong> comments in Approvals. Reads follow granted scope.
        </li>
      </ol>
      <details>
        <summary>Local bridge setup</summary>
        <p>
          On a trusted host, set <code>ONLEASH_API</code> and <code>ONLEASH_PAIR_CODE</code>.
        </p>
        <p>
          Run <code>node examples/integrations/local.mjs</code> within 60 seconds. Clear the code.
        </p>
        <p>
          Launch <code>node /absolute/path/to/packages/mcp/dist/index.js</code> from a built
          checkout.
        </p>
        <p>
          Use the API origin and the helper’s <code>ONLEASH_CONNECTION_ID</code> and{' '}
          <code>ONLEASH_ACCESS_TOKEN</code>. Never share organization keys.
        </p>
      </details>
    </details>
  );
}
