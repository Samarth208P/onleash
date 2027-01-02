'use client';
import { Effect, State, walletError } from '../../features/agents/status';
import { download } from '../../lib/download';
import { Passkey } from './passkey';
import { GithubButton } from './github-button';
import { registrationNotice } from './destination';
import { useState, useEffect } from 'react';
import { useAccount, useSignMessage } from 'wagmi';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { platformRead } from '../platform/actions';
import {
  profileExport,
  deleteAccount,
  sessions,
  revokeSession,
  revokeAll,
  disableLostMethod,
  revokeOthers,
  walletLink,
  verifyLink,
} from './actions';

export function SignInStatus({ signedIn }: { signedIn: boolean }) {
  const [status, setStatus] = useState('');
  const [linkAttempt, setLinkAttempt] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('signin')) return;
    setLinkAttempt(url.hash === '#settings');
    setStatus(url.searchParams.get('signin') ?? '');
    url.searchParams.delete('signin');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, []);
  // Only a failed link from Settings remains relevant to an authenticated owner.
  if (signedIn && !linkAttempt) return null;
  if (status === 'closed')
    return (
      <p className="platform-note" role="status">
        {registrationNotice} <a href="/demo">Try the guided demo</a>
      </p>
    );
  if (status === 'cancelled')
    return (
      <p className="platform-note" role="status">
        GitHub sign-in cancelled. Try again or choose another sign-in method.
      </p>
    );
  if (!['unavailable', 'failed'].includes(status)) return null;
  return (
    <p className="platform-note platform-error" role="alert">
      {status === 'unavailable'
        ? 'GitHub sign-in is unavailable.'
        : 'GitHub sign-in could not be completed.'}{' '}
      Try again or use a linked passkey or wallet. After signing in, open Settings and review
      Sign-in and recovery.
    </p>
  );
}

export function AccountSecurity() {
  const [account, setAccount] = useState('');
  const [disabled, setDisabled] = useState<string[]>([]);
  const [methods, setMethods] = useState<{ provider: string; provider_id: string }[]>([]);
  const [active, setActive] = useState<Awaited<ReturnType<typeof sessions>>>([]);
  const [message, setMessage] = useState('');
  const [phase, setPhase] = useState('');
  const [busy, setBusy] = useState(false);
  const { address } = useAccount(),
    { signMessageAsync } = useSignMessage(),
    { openConnectModal } = useConnectModal();
  async function refresh() {
    const [me, items] = await Promise.all([platformRead('/me', 'owner'), sessions()]);
    if (!me.ok) throw Error();
    const profile = me.data as {
      owner_id: string;
      identities: typeof methods;
      disabled_methods?: { lost: string }[];
    };
    setMethods(profile.identities);
    setAccount(profile.owner_id);
    setDisabled(profile.disabled_methods?.map((item) => item.lost) ?? []);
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
    } catch (e) {
      setMessage(
        e instanceof Error && e.name === 'WalletPrompt'
          ? e.message
          : 'Account update failed. Sign in again and retry.',
      );
    } finally {
      setPhase('');
      setBusy(false);
    }
  }
  return (
    <section className="platform-panel flow">
      <h2>Sign-in and recovery</h2>
      <Passkey />
      <p>
        Download your linked identities, workspace roles and agent profiles as JSON. Sign in within
        five minutes of downloading. Keep the file private.
      </p>
      <button
        type="button"
        className="btn"
        disabled={busy || !account}
        onClick={async () => {
          setBusy(true);
          setMessage('');
          try {
            const data = await profileExport(account);
            download([JSON.stringify(data, null, 2)], 'json', 'onleash-profile');
            setMessage('Profile download started.');
          } catch {
            setMessage('Profile download failed. Sign in again and retry.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Download account profile
      </button>
      <p>
        Add a backup sign-in method within five minutes of signing in. If you lose a device, sign in
        with another enrolled method. Disable the lost sign-in below within five minutes. If you
        have no remaining proof, access cannot be restored.
      </p>
      {methods.map((m) => (
        <div key={m.provider} className="account-method">
          <span>
            {m.provider === 'github' ? 'GitHub ID' : 'Wallet'} <code>{m.provider_id}</code>
          </span>
          {disabled.includes(m.provider) ? (
            <span>Sign-in disabled</span>
          ) : (
            <button
              type="button"
              className="btn small"
              disabled={busy || !account}
              onClick={async () => {
                const name = m.provider === 'github' ? 'GitHub' : 'wallet';
                if (
                  !window.confirm(
                    'Permanently disable ' +
                      name +
                      ' sign-in for this account? You will be signed out everywhere. Sign back in with your other method.',
                  )
                )
                  return;
                setBusy(true);
                try {
                  await disableLostMethod(m.provider, account);
                  window.location.replace('/platform');
                } catch {
                  setMessage(
                    'Could not confirm recovery. Sign in with a different enrolled method and check your settings.',
                  );
                  setBusy(false);
                }
              }}
            >
              Disable lost {m.provider === 'github' ? 'GitHub' : 'wallet'} sign-in
            </button>
          )}
        </div>
      ))}
      {methods.length === 1 &&
        (methods[0]?.provider === 'wallet' ? (
          <GithubButton />
        ) : (
          <>
            {address && (
              <Effect target={address} kind="Signature · No gas">
                This wallet can sign in to your account.
              </Effect>
            )}
            <button
              type="button"
              className="btn"
              disabled={busy || (!address && !openConnectModal)}
              title={!address && !openConnectModal ? 'Loading wallets' : undefined}
              onClick={() => {
                if (!address) {
                  openConnectModal?.();
                  return;
                }
                void run(async () => {
                  setPhase('Preparing signature…');
                  const c = await walletLink(address);
                  setPhase('Awaiting wallet…');
                  let signature;
                  try {
                    signature = await signMessageAsync({ message: c.message });
                  } catch (e) {
                    const reason = new Error(walletError(e));
                    reason.name = 'WalletPrompt';
                    throw reason;
                  }
                  setPhase('Verifying signature…');
                  await verifyLink(c.challenge_id, signature);
                });
              }}
            >
              {phase ? (
                <State tone="busy">{phase}</State>
              ) : address ? (
                'Link wallet'
              ) : (
                'Connect wallet'
              )}
            </button>
          </>
        ))}
      <h3>Active sessions</h3>
      <p>Device names are estimates. Times are local to this browser.</p>
      {active.map((item) => (
        <div key={item.id} className="platform-section-head">
          <p>
            <strong>
              {item.device_label}
              {item.current_session ? ' · This session' : ''}
            </strong>
            <br />
            Signed in {new Date(item.created_at).toLocaleString()}
            <br />
            Expires {new Date(item.expires_at).toLocaleString()}
          </p>
          {!item.current_session && (
            <button
              type="button"
              className="btn small"
              disabled={busy}
              aria-label={
                'End session on ' +
                item.device_label +
                ' signed in ' +
                new Date(item.created_at).toLocaleString()
              }
              onClick={() => void run(() => revokeSession(item.id))}
            >
              End session
            </button>
          )}
        </div>
      ))}
      {active.some((s) => !s.current_session) && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void run(revokeOthers)}
        >
          {busy && !phase ? 'Signing out…' : 'End other sessions'}
        </button>
      )}
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={async () => {
          if (
            !window.confirm(
              'Sign out on every device, including this one? Workspace sessions opened from these sign-ins will also end.',
            )
          )
            return;
          setBusy(true);
          try {
            await revokeAll();
            window.location.replace('/platform');
          } catch {
            setMessage('Could not confirm sign-out. Refresh and try again.');
            setBusy(false);
          }
        }}
      >
        Sign out everywhere
      </button>
      <h3>Delete account</h3>
      <p>
        Download your profile first. Transfer or archive workspaces where you are the only owner,
        then sign in again within five minutes of deletion.
      </p>
      <p>
        Deletion ends all sessions, removes your memberships and passkeys, disables your agents and
        revokes their access. Linked sign-in methods stay reserved unless an operator approves a
        fresh account after review. A new account starts empty. Audit records and public posts may
        remain.
      </p>
      <button
        type="button"
        className="btn danger"
        disabled={busy || !account}
        onClick={async () => {
          if (
            !window.confirm(
              'Permanently delete this account and disable all its agents? This cannot be undone.',
            )
          )
            return;
          setBusy(true);
          setMessage('');
          try {
            await deleteAccount(account);
            window.location.replace('/platform');
          } catch {
            setMessage(
              'Could not confirm deletion. Check workspace ownership and sign in again before retrying.',
            );
            setBusy(false);
          }
        }}
      >
        Delete account
      </button>
      <p role={message && message !== 'Account updated.' ? 'alert' : 'status'}>{message}</p>
    </section>
  );
}
