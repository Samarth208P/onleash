'use client';
import { Passkey } from './passkey';
import { useState, useEffect } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { platformRead } from '../platform/actions';
import { github, sessions, revokeOthers, walletLink, verifyLink } from './actions';

export function SignInStatus() {
  const [status, setStatus] = useState('');
  useEffect(() => {
    setStatus(new URLSearchParams(window.location.search).get('signin') ?? '');
  }, []);
  if (!status) return null;
  return (
    <p className="platform-note platform-error" role="alert">
      {status === 'unavailable'
        ? 'GitHub sign-in is unavailable. Check configuration or sign in again before linking.'
        : 'GitHub sign-in could not be completed. Use the original sign-in method if that account is already linked.'}
    </p>
  );
}

export function AccountSecurity() {
  const [methods, setMethods] = useState<{ provider: string; provider_id: string }[]>([]);
  const [active, setActive] = useState<Awaited<ReturnType<typeof sessions>>>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const { address } = useAccount(),
    { signMessageAsync } = useSignMessage(),
    { openConnectModal } = useConnectModal();
  async function refresh() {
    const [me, items] = await Promise.all([platformRead('/me', 'owner'), sessions()]);
    if (!me.ok) throw Error();
    setMethods((me.data as { identities: typeof methods }).identities);
    setActive(items);
  }
  useEffect(() => {
    void refresh().catch(() => setMessage('Could not load sign-in methods.'));
  }, []);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
      await refresh();
      setMessage('Account updated.');
    } catch {
      setMessage(
        'Could not update this account. Sign in again and check that the credential is unused.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="platform-panel">
      <h2>Sign-in and recovery</h2>
      <Passkey />
      <p>
        Link a second method within five minutes of signing in. Either method can restore access if
        you lose the other.
      </p>
      {methods.map((m) => (
        <p key={m.provider}>
          {m.provider === 'github' ? 'GitHub ID' : 'Wallet'} <code>{m.provider_id}</code>
        </p>
      ))}
      {methods.length === 1 &&
        (methods[0]?.provider === 'wallet' ? (
          <form action={github.bind(null, true)}>
            <button className="btn">Link GitHub</button>
          </form>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              if (!address) {
                openConnectModal?.();
                return;
              }
              void run(async () => {
                const c = await walletLink(address);
                await verifyLink(c.challenge_id, await signMessageAsync({ message: c.message }));
              });
            }}
          >
            {address ? 'Sign to link wallet' : 'Connect optional wallet'}
          </button>
        ))}
      <h3>Active sessions</h3>
      {active.map((item) => (
        <p key={item.id}>
          {item.current_session ? 'This session' : 'Other session'} · Expires{' '}
          {new Date(item.expires_at).toLocaleString()}
        </p>
      ))}
      {active.some((s) => !s.current_session) && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void run(revokeOthers)}
        >
          Sign out other sessions
        </button>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
