'use client';
import { useEffect, useState } from 'react';
import { platformWrite } from '../../app/platform/actions';
import { rotationPayload, type Challenge } from './owner';

type Controls = { refresh: () => Promise<void> };
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Request interrupted. Refresh to confirm the result.';

export function EmergencyPause({ refresh }: Controls) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function pause() {
    if (
      !window.confirm(
        'Pause every current agent? This blocks new operations through onleash. Resume each agent separately. Completed work and independent access remain.',
      )
    )
      return;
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
        {busy ? 'Pausing…' : 'Pause all agents'}
      </button>
      {error && <p role="alert">{error}</p>}
      {done && <p role="status">Pause applied. Resume agents individually.</p>}
    </div>
  );
}
export function Rotation({ id, refresh }: Controls & { id: string }) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  return (
    <details className="owner-record">
      <summary>Rotate signing key</summary>
      <p>
        Rotation revokes every connection for this agent. Reconnect each app after switching keys.
        Earlier public keys remain available for verification.
      </p>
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
            <pre className="platform-code">{challenge.message}</pre>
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
          {busy
            ? 'Checking…'
            : challenge
              ? 'Rotate key and revoke connections'
              : 'Create rotation challenge'}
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
            Single-use MCP code · Valid until {new Date(pair.expires_at).toLocaleTimeString()}. Use
            only in the local pairing helper. Keep it out of chat and shell history.
          </p>
          <pre className="platform-code">{pair.code}</pre>
          <button className="btn small" onClick={() => setPair(null)}>
            Hide code
          </button>
        </>
      ) : (
        <button className="btn small" disabled={busy} onClick={() => void issue()}>
          Get one-minute MCP code
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function PairingGuide() {
  return (
    <details className="platform-panel owner-pairing">
      <summary>Connect a local MCP assistant</summary>
      <p>
        Use a trusted local host with the onleash bridge. Pairing authorizes a specific connection.
        The assistant proves a separate signing key only through agent registration.
      </p>
      <ol>
        <li>
          Register an agent. Open the GitHub invitation from your app and review the repository,
          permissions, expiry and call limit before approving.
        </li>
        <li>
          Under Connections and usage, select Get one-minute MCP code. On your trusted local host,
          set <code>ONLEASH_API</code> to the API origin and <code>ONLEASH_PAIR_CODE</code> to the
          code. Run <code>node examples/integrations/local.mjs</code> within 60 seconds. Clear the
          code from your environment.
        </li>
        <li>
          Configure the local MCP server to run{' '}
          <code>node /absolute/path/to/packages/mcp/dist/index.js</code> from a built onleash
          checkout.
        </li>
        <li>
          Set <code>ONLEASH_API</code> to the API origin and <code>ONLEASH_CONNECTION_ID</code> to
          the approved connection. Load the connection ID and <code>ONLEASH_ACCESS_TOKEN</code> from
          the local helper&apos;s environment file. Never share an organization key with the
          assistant or paste credentials into chat.
        </li>
        <li>
          Ask the assistant to use <code>propose_github</code> for a repository read, issue read or
          comment proposal. Review comments in Approvals and check <code>action_status</code> for
          the result.
        </li>
      </ol>
      <p>
        Revoking the connection stops future requests through this bridge. Other access the
        assistant holds remains separate.
      </p>
    </details>
  );
}
