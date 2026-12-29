'use client';
import { State, Effect } from '../../features/agents/status';
import { useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { beginPasskey, finishPasskey, managePasskeys } from './actions';

export function Passkey({ login }: { login?: () => void | Promise<void> }) {
  const [confirm, setConfirm] = useState('');
  const [phase, setPhase] = useState('');
  const [failed, setFailed] = useState(false);
  const busy = !!phase;
  const [message, setMessage] = useState(''),
    [keys, setKeys] = useState<{ credential_id: string; created_at: string }[]>([]);
  async function run(mode: 'manage' | 'enroll' | 'login', remove?: string) {
    if (busy) return;
    setFailed(false);
    setPhase(
      mode === 'manage'
        ? remove
          ? 'Removing passkey…'
          : 'Loading passkeys…'
        : 'Preparing passkey…',
    );
    setMessage('');
    try {
      if (mode === 'manage') {
        const result = await managePasskeys(remove);
        setConfirm('');
        setKeys(result.items);
        if (remove) setMessage('Passkey removed.');
        if (!result.items.length) setMessage('No saved passkeys.');
        return;
      }
      const { id, options } = await beginPasskey(mode);
      setPhase('Awaiting device…');
      const response =
        mode === 'login'
          ? await startAuthentication({
              optionsJSON: options as Parameters<typeof startAuthentication>[0]['optionsJSON'],
            })
          : await startRegistration({
              optionsJSON: options as Parameters<typeof startRegistration>[0]['optionsJSON'],
            });
      setPhase('Verifying passkey…');
      await finishPasskey(mode, id, response);
      if (login) await login();
      else {
        setMessage('Passkey registered.');
        setKeys((await managePasskeys()).items);
      }
    } catch {
      setFailed(true);
      setMessage(
        login
          ? 'Passkey sign-in did not finish. Try another sign-in method.'
          : remove
            ? 'Could not confirm removal. Keep another sign-in method and retry within five minutes of signing in.'
            : 'Sign in again and confirm the passkey request within five minutes.',
      );
    } finally {
      setPhase('');
    }
  }
  return (
    <div className="platform-actions">
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => void run(login ? 'login' : 'enroll')}
      >
        {login ? 'Use passkey' : 'Add passkey'}
      </button>
      {!login && (
        <button type="button" className="btn" disabled={busy} onClick={() => void run('manage')}>
          Manage passkeys
        </button>
      )}
      {keys.map((k) => (
        <div key={k.credential_id}>
          {confirm === k.credential_id ? (
            <>
              <Effect target={'Passkey · ' + new Date(k.created_at).toLocaleString()}>
                Permanently removes this sign-in method. Keep another available.
              </Effect>
              <button className="btn" disabled={busy} onClick={() => setConfirm('')}>
                Cancel
              </button>
              <button
                className="btn scope-final"
                disabled={busy}
                onClick={() => void run('manage', k.credential_id)}
              >
                {failed ? 'Retry' : 'Confirm removal'}
              </button>
            </>
          ) : (
            <>
              Added {new Date(k.created_at).toLocaleString()}{' '}
              <button
                className="btn small danger"
                disabled={busy}
                onClick={() => {
                  setFailed(false);
                  setConfirm(k.credential_id);
                }}
              >
                Remove passkey
              </button>
            </>
          )}
        </div>
      ))}
      {busy && (
        <p role="status">
          <State tone="busy">{phase}</State>
        </p>
      )}
      {message && (
        <p role={failed ? 'alert' : 'status'}>
          <State tone={failed ? 'blocked' : 'ok'}>{message}</State>
        </p>
      )}
    </div>
  );
}
