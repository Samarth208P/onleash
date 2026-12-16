'use client';
import { useState } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { beginPasskey, finishPasskey, managePasskeys } from './actions';

export function Passkey({ login }: { login?: () => void }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [keys, setKeys] = useState<{ credential_id: string; created_at: string }[]>([]);
  async function run(mode: 'manage' | 'enroll' | 'login', remove?: string) {
    setBusy(true);
    setMessage('');
    try {
      if (mode === 'manage') {
        const result = await managePasskeys(remove);
        setKeys(result.items);
        if (!result.items.length) setMessage('No saved passkeys.');
        return;
      }
      const { id, options } = await beginPasskey(mode);
      const response =
        mode === 'login'
          ? await startAuthentication({
              optionsJSON: options as Parameters<typeof startAuthentication>[0]['optionsJSON'],
            })
          : await startRegistration({
              optionsJSON: options as Parameters<typeof startRegistration>[0]['optionsJSON'],
            });
      await finishPasskey(mode, id, response);
      if (login) login();
      else {
        setMessage('Passkey registered.');
        setKeys((await managePasskeys()).items);
      }
    } catch {
      setMessage(
        login
          ? 'Passkey sign-in did not finish. Try another sign-in method.'
          : 'Sign in again and confirm the passkey request within five minutes.',
      );
    } finally {
      setBusy(false);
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
        {login ? 'Sign in with passkey' : 'Add passkey'}
      </button>
      {!login && (
        <button type="button" className="btn" disabled={busy} onClick={() => void run('manage')}>
          Manage passkeys
        </button>
      )}
      {keys.map((k) => (
        <p key={k.credential_id}>
          Added {new Date(k.created_at).toLocaleString()}{' '}
          <button
            disabled={busy}
            type="button"
            onClick={() => {
              if (window.confirm('Remove this passkey? Keep another sign-in method available.'))
                void run('manage', k.credential_id);
            }}
          >
            Remove passkey
          </button>
        </p>
      ))}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
