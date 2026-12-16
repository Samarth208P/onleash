'use client';
import { Passkey } from '../auth/passkey';
import Link from 'next/link';
import { AccountSecurity, SignInStatus } from '../auth/account-security';
import { canPair } from '../../features/agents/owner';
import { EmergencyPause, PairingGuide, PairCode } from '../../features/agents/controls';
import { Inbox, AgentProfile } from '../../features/agents/dashboard';
import { DeskBar, Scene, useAppearance } from '../../features/agents/desk';
import { github } from '../auth/actions';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { getAddress, isAddress } from 'viem';
import { useAccount, useSignMessage } from 'wagmi';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import type {
  PlatformAgent,
  PlatformConnection,
  PlatformDecision,
  PlatformEvent,
} from '@leash/shared';
import { WalletProviders } from '../participant/[token]/wallet';
import { IntegrationKit } from './integration-kit';
import { ManagedAgent, OwnedOrganizations, OwnerJobs, ServiceReadiness } from './managed-workspace';
import {
  ownerChallenge,
  ownerSignIn,
  organizationSignIn,
  platformRead,
  platformSignOut,
  platformWrite,
} from './actions';

type Reply = Awaited<ReturnType<typeof platformRead>>;
function value<T>(r: Reply): T {
  if (!r.ok) throw new Error(r.error);
  return r.data as T;
}
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : 'The action could not be completed. Please retry.';
const date = (s: string) => new Date(s).toLocaleString();
function Button({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="btn black" type="button" {...props}>
      {children}
    </button>
  );
}
/** Checksummed and shortened, so a session address and a wallet address read the same. */
const short = (a: string) => {
  const s = isAddress(a, { strict: false }) ? getAddress(a) : a;
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
};
/** The browser wallet's live state, separate from the signed-in session. */
function WalletStatus({ owner }: { owner?: string }) {
  const { address, connector } = useAccount(),
    { openConnectModal } = useConnectModal();
  const differs = Boolean(owner && address && owner.toLowerCase() !== address.toLowerCase());
  return (
    <div className="wallet-status" role="status">
      <span className={'wallet-dot' + (address ? ' on' : '')} aria-hidden="true" />
      {address ? (
        <span>
          Wallet connected
          {connector?.name ? ` · ${connector.name}` : ''} ·{' '}
          <code title={address}>{short(address)}</code>
        </span>
      ) : (
        <span>No wallet connected</span>
      )}
      {!address && owner && openConnectModal && (
        <button type="button" className="link-button" onClick={() => openConnectModal()}>
          Connect
        </button>
      )}
      {differs && <span className="wallet-warning">This wallet is not the signed-in owner.</span>}
    </div>
  );
}
/** A modal panel over the page; Escape, the close button or the backdrop dismiss it. */
function Dialog({
  title,
  open,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    wanted = useRef(open);
  useEffect(() => {
    wanted.current = open;
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="platform-dialog"
      aria-labelledby={title.replaceAll(' ', '-')}
      // Escape: close through state, so the prop and the element never disagree.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // Any other close the visitor made; closes made from the prop are not reported back.
      onClose={() => {
        if (wanted.current) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {open && (
        <div className="platform-dialog-body">
          <div className="platform-dialog-head">
            <h2 id={title.replaceAll(' ', '-')}>{title}</h2>
            <button type="button" className="dialog-close" aria-label="Close" onClick={onClose}>
              ×
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
function Notice({ text, error = false }: { text: string; error?: boolean }) {
  return text ? (
    <p
      role={error ? 'alert' : 'status'}
      className={'platform-note' + (error ? ' platform-error' : '')}
    >
      {text}
    </p>
  ) : null;
}
function WalletLogin({ done, invite }: { done: () => void; invite: string }) {
  const { address } = useAccount(),
    { openConnectModal } = useConnectModal(),
    { signMessageAsync } = useSignMessage();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <div className="platform-panel desk-login">
      <h2>Sign in</h2>
      <p>GitHub verifies your identity. You choose which repositories to connect later.</p>
      <form action={github.bind(null, false)}>
        <input type="hidden" name="invite" value={invite} />
        <button className="btn black">Continue with GitHub</button>
      </form>
      <Passkey login={done} />
      <details className="desk-wallet">
        <summary>Already use a wallet?</summary>
        <p>Sign in with it first, then link GitHub in Settings.</p>
        <WalletStatus />
        <div className="platform-actions">
          <button
            type="button"
            className={'btn' + (address ? '' : ' black')}
            disabled={!openConnectModal || busy}
            onClick={() => openConnectModal?.()}
          >
            {address ? 'Change wallet' : 'Connect wallet'}
          </button>
          {address && (
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  const challenge = value<{ challenge_id: string; message: string }>(
                    await ownerChallenge(address),
                  );
                  const signature = await signMessageAsync({ message: challenge.message });
                  value(await ownerSignIn(challenge.challenge_id, signature));
                  done();
                } catch {
                  setError('Sign-in was not completed. Check your wallet, then try again.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Waiting for signature…' : 'Sign in with wallet'}
            </Button>
          )}
        </div>
        <Notice text={error} error />
      </details>
    </div>
  );
}
function OwnerBoundary({
  children,
  landing = false,
  invite = '',
}: {
  landing?: boolean;
  invite?: string;
  children: (owner: string, signOut: () => Promise<void>) => ReactNode;
}) {
  const [owner, setOwner] = useState(''),
    [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await platformRead('/me', 'owner');
      setOwner(r.ok ? value<{ owner: string }>(r).owner : '');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <>
      <SignInStatus />
      {loading ? (
        <p role="status">Checking your session…</p>
      ) : owner ? (
        children(owner, async () => {
          await platformSignOut('owner');
          if (landing) window.history.replaceState(null, '', window.location.pathname);
          setOwner('');
        })
      ) : landing ? (
        <div className="desk-welcome">
          <section className="desk-poster">
            <h1>
              Your agents,
              <br />
              <em>your authority.</em>
            </h1>
            <p>See what your agents can access. Review requests and stop access at any time.</p>
            <Scene />
          </section>
          <div className="desk-entry">
            <WalletLogin invite={invite} done={() => void load()} />
            <Link className="desk-demo" href="/demo">
              <span>
                Try the guided demo<small>Sample data · No sign-in required</small>
              </span>
              <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>
      ) : (
        <WalletLogin invite={invite} done={() => void load()} />
      )}
    </>
  );
}
export function PlatformWorkspace({ apiOrigin }: { apiOrigin: string }) {
  return (
    <WalletProviders>
      <Workspace apiOrigin={apiOrigin} />
    </WalletProviders>
  );
}
function Workspace({ apiOrigin }: { apiOrigin: string }) {
  const [tab, setTab] = useState<'owner' | 'organization'>('owner');
  const theme = useAppearance();
  return (
    <main className="platform desk" data-dark={theme.dark}>
      <DeskBar {...theme}>
        <button onClick={() => setTab(tab === 'owner' ? 'organization' : 'owner')}>
          {tab === 'owner' ? 'For organizations' : 'For agent owners'}
        </button>
      </DeskBar>
      {tab === 'owner' ? (
        <OwnerBoundary landing>
          {(owner, signOut) => <OwnerWorkspace owner={owner} signOut={signOut} />}
        </OwnerBoundary>
      ) : (
        <div className="desk-body">
          <h1>Organizations</h1>
          <OrganizationWorkspace apiOrigin={apiOrigin} />
        </div>
      )}
    </main>
  );
}
const sections = ['Home', 'Agents', 'Approvals', 'Activity', 'Settings', 'Developer tools'];
const routes = ['owner-home', 'agents', 'approvals', 'activity', 'settings', 'developers'];
function OwnerWorkspace({ owner, signOut }: { owner: string; signOut: () => Promise<void> }) {
  const [agents, setAgents] = useState<PlatformAgent[]>([]),
    [connections, setConnections] = useState<PlatformConnection[]>([]),
    [activity, setActivity] = useState<PlatformDecision[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [dialog, setDialog] = useState<'managed' | 'register' | null>(null);
  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      const [a, c, l] = await Promise.all([
        platformRead('/agents', 'owner'),
        platformRead('/owner/connections', 'owner'),
        platformRead('/owner/activity', 'owner'),
      ]);
      setAgents(value<{ items: PlatformAgent[] }>(a).items);
      setConnections(value<{ items: PlatformConnection[] }>(c).items);
      setActivity(value<{ items: PlatformDecision[] }>(l).items);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const [view, setView] = useState(0);
  useEffect(() => {
    function navigate() {
      const index = routes.indexOf(window.location.hash.slice(1));
      setView(Math.max(0, index));
      window.scrollTo(0, 0);
    }
    navigate();
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const home = view === 0;
  return (
    <div className="desk-body">
      <nav className="desk-nav" aria-label="Owner workspace">
        {sections.map((name, i) => (
          <a key={name} href={'#' + routes[i]} aria-current={i === view ? 'page' : undefined}>
            {name}
          </a>
        ))}
      </nav>
      <div className="desk-heading">
        <div>
          <h1>{home ? 'Your workspace' : sections[view]}</h1>
          {home && (
            <p>
              {agents.length} {agents.length === 1 ? 'agent' : 'agents'} ·{' '}
              {connections.filter((c) => c.active).length} active connections
            </p>
          )}
        </div>
        {home && <Scene />}
      </div>
      <div className="platform-account">
        <div className="platform-account-who">
          <span className="platform-account-label">Signed in as</span>
          <code title={owner}>{short(owner)}</code>
          {isAddress(owner) && <WalletStatus owner={owner} />}
        </div>
        <div className="platform-account-actions">
          <button
            type="button"
            className="btn small"
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          {!!agents.length && <EmergencyPause refresh={load} />}
          <button type="button" className="btn small black" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
      <Notice text={error} error />
      <div className={home ? 'desk-overview' : ''}>
        {!loading && (home || view === 2 || view === 3) && (
          <Inbox key={view} outcomes={view === 3} />
        )}
        {(home || view === 1) && (
          <>
            <section className="platform-section desk-agents">
              <div className="platform-section-head">
                <h2>Your agents</h2>
                <div className="platform-account-actions">
                  <button
                    type="button"
                    className="btn small black"
                    onClick={() => setDialog('managed')}
                  >
                    ＋ Create a research agent
                  </button>
                  <button type="button" className="btn small" onClick={() => setDialog('register')}>
                    Register an existing agent
                  </button>
                </div>
              </div>
              {view === 1 && <PairingGuide />}
              {loading && !agents.length ? (
                <p role="status">Loading agents…</p>
              ) : !agents.length ? (
                <div className="platform-empty">
                  <img src="/art/pass.webp" alt="" width="76" height="92" />
                  <h3>No agents yet</h3>
                  <p>Register an existing assistant or create a research agent to get started.</p>
                  <a className="desk-inline" href={home ? '#agents' : '/demo'}>
                    {home ? 'See pairing instructions' : 'Try the guided demo'} ↗
                  </a>
                </div>
              ) : (
                <div className="agent-cards">
                  {agents.map((a) => (
                    <article className="platform-row agent-card" key={a.id}>
                      <h3>{a.name}</h3>
                      <p>
                        {a.disabled_at
                          ? 'Disabled · '
                          : 'paused_at' in a && a.paused_at
                            ? 'Paused · '
                            : ''}
                        {a.managed ? 'Managed' : 'External'} ·{' '}
                        {connections.filter((c) => c.agent_id === a.id && c.active).length} active
                        connections
                      </p>
                      <details>
                        <summary>Identity details</summary>
                        <p>{a.description}</p>
                        <p className="platform-muted">{a.endpoint}</p>
                        <p>
                          {a.managed
                            ? 'Managed runtime · Signing key held by Leash'
                            : 'Agent key proven · Endpoint self-reported'}
                          {a.disabled_at ? ' · Disabled' : ''}
                        </p>
                        <code>{a.id}</code>
                      </details>
                      <AgentProfile agent={a} connections={connections} refresh={load} />
                      {!a.disabled_at && (
                        <details>
                          <summary>Permanent disablement</summary>
                          <div className="platform-actions">
                            <button
                              type="button"
                              className="btn small danger"
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    `Disable ${a.name} permanently? Its connections stop working, and it can't be re-enabled or registered again.`,
                                  )
                                )
                                  return;
                                try {
                                  value(await platformWrite(`/agents/${a.id}/disable`, 'owner'));
                                  await load();
                                } catch (e) {
                                  setError(errorText(e));
                                }
                              }}
                            >
                              Disable agent and its connections
                            </button>
                            <p className="platform-muted">
                              Permanent: a disabled agent can&apos;t be re-enabled, and its key
                              can&apos;t be registered again.
                            </p>
                          </div>
                        </details>
                      )}
                    </article>
                  ))}
                </div>
              )}
              {home && agents.length > 0 && (
                <a className="desk-inline" href="#agents">
                  Manage connections →
                </a>
              )}
              <Dialog
                title="New research agent"
                open={dialog === 'managed'}
                onClose={() => setDialog(null)}
              >
                <ManagedAgent
                  onRegister={() => setDialog('register')}
                  done={async () => {
                    setDialog(null);
                    await load();
                    window.location.hash = 'agents';
                  }}
                />
              </Dialog>
              <Dialog
                title="Register an agent you run"
                open={dialog === 'register'}
                onClose={() => setDialog(null)}
              >
                <RegisterAgent
                  done={async () => {
                    setDialog(null);
                    await load();
                    window.location.hash = 'agents';
                  }}
                />
              </Dialog>
            </section>
          </>
        )}
      </div>
      {view === 1 && <Connections items={connections} audience="owner" refresh={load} />}
      {view === 3 && (
        <>
          <OwnerJobs key={activity.length} />
          <Activity items={activity} />
        </>
      )}
      {view === 4 && <AccountSecurity />}
      {view === 5 && (
        <>
          <ServiceReadiness />
          <OwnedOrganizations />
        </>
      )}
    </div>
  );
}
function RegisterAgent({ done }: { done: () => Promise<void> }) {
  const [challenge, setChallenge] = useState<{ challenge_id: string; message: string } | null>(
      null,
    ),
    [signature, setSignature] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  return (
    <div>
      <p>
        Only actions routed through participating apps are governed here. Independent access remains
        separate.
      </p>
      <p>Use the agent’s Ed25519 public key. Keep its private key in the agent runtime.</p>
      {!challenge ? (
        <form
          className="platform-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setBusy(true);
            setError('');
            try {
              setChallenge(
                value(
                  await platformWrite('/agents/challenge', 'owner', {
                    name: f.get('name'),
                    description: f.get('description'),
                    endpoint: f.get('endpoint'),
                    public_key: f.get('public_key'),
                  }),
                ),
              );
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Agent name
            <input name="name" required maxLength={120} placeholder="Repository researcher" />
          </label>
          <label>
            What does it do?
            <textarea name="description" maxLength={1000} />
          </label>
          <label>
            Agent endpoint
            <input name="endpoint" type="url" required placeholder="https://agent.example.com" />
          </label>
          <label>
            Ed25519 public key
            <textarea name="public_key" required placeholder="-----BEGIN PUBLIC KEY-----" />
          </label>
          <Button type="submit" disabled={busy}>
            {busy ? 'Preparing proof…' : 'Create ownership challenge'}
          </Button>
        </form>
      ) : (
        <form
          className="platform-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              value(
                await platformWrite('/agents', 'owner', {
                  challenge_id: challenge.challenge_id,
                  signature: signature.trim(),
                }),
              );
              setChallenge(null);
              setSignature('');
              await done();
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p>
            Have your agent sign these exact UTF-8 bytes with its Ed25519 key within five minutes.
            Paste the base64url signature below.
          </p>
          <pre className="platform-code">{challenge.message}</pre>
          <label>
            Agent signature
            <textarea required value={signature} onChange={(e) => setSignature(e.target.value)} />
          </label>
          <Button type="submit" disabled={busy}>
            Verify and register
          </Button>
          <button type="button" className="btn" onClick={() => setChallenge(null)}>
            Start a new challenge
          </button>
        </form>
      )}
      <Notice text={error} error />
    </div>
  );
}
export function OrganizationWorkspace({ apiOrigin }: { apiOrigin: string }) {
  const [events, setEvents] = useState<PlatformEvent[]>([]),
    [connections, setConnections] = useState<PlatformConnection[]>([]),
    [activity, setActivity] = useState<PlatformDecision[]>([]),
    [connected, setConnected] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [key, setKey] = useState(''),
    [creating, setCreating] = useState(false),
    [copied, setCopied] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await platformRead('/events', 'organization');
      if (!r.ok) {
        setConnected(false);
        setError(r.error);
        return;
      }
      setEvents(value<{ items: PlatformEvent[] }>(r).items);
      setConnected(true);
      const [c, l] = await Promise.all([
        platformRead('/organization/connections', 'organization'),
        platformRead('/organization/activity', 'organization'),
      ]);
      setConnections(value<{ items: PlatformConnection[] }>(c).items);
      setActivity(value<{ items: PlatformDecision[] }>(l).items);
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (loading && !connected) return <p role="status">Checking organization access…</p>;
  if (!connected)
    return (
      <>
        <section className="platform-panel">
          <h2>Create your organization</h2>
          <p>
            Sign in with your wallet to create and administer a workspace. No transaction is sent.
          </p>
          <WalletProviders>
            <OwnerBoundary>{() => <OwnedOrganizations />}</OwnerBoundary>
          </WalletProviders>
        </section>
        <section className="platform-panel">
          <h2>Already have an organization key?</h2>
          <p>
            Open an existing workspace using the key issued by its administrator. You can explore
            the{' '}
            <a
              href={
                new URL(
                  '/connect',
                  process.env.NEXT_PUBLIC_RECEIVER_URL || 'https://onleash-portal.vercel.app',
                ).href
              }
            >
              hosted connection demo
            </a>{' '}
            first. No database, wallet transaction or deployment is needed to configure an event
            here.
          </p>
          <form
            className="platform-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setLoading(true);
              try {
                value(await organizationSignIn(key.trim()));
                setKey('');
                await load();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setLoading(false);
              }
            }}
          >
            <label>
              Organization API key
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                required
                autoComplete="off"
              />
            </label>
            <Button type="submit" disabled={loading}>
              Open organization workspace
            </Button>
          </form>
          <Notice text={error} error />
        </section>
      </>
    );
  return (
    <>
      <div className="platform-account">
        <div className="platform-account-who platform-account-state">
          <span className="wallet-dot on" aria-hidden="true" />
          <span className="platform-account-label">Organization workspace connected</span>
        </div>
        <div className="platform-account-actions">
          <Link className="btn small" href="/dashboard">
            Qualification requests
          </Link>
          <button
            type="button"
            className="btn small"
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            type="button"
            className="btn small black"
            onClick={async () => {
              await platformSignOut('organization');
              setConnected(false);
              setError('');
            }}
          >
            Disconnect organization
          </button>
        </div>
      </div>
      <Notice text={error} error />
      <ol className="workspace-journey" aria-label="Organization workflow">
        <li>
          <strong>Publish rules</strong>
          <span>Choose the exact repository and permitted work</span>
        </li>
        <li>
          <strong>Invite owners</strong>
          <span>Each owner approves their agent’s access</span>
        </li>
        <li>
          <strong>Review operations</strong>
          <span>Inspect decisions and revoke at any time</span>
        </li>
      </ol>
      <section className="platform-section">
        <div className="platform-section-head">
          <h2>Your events and tasks</h2>
          <button type="button" className="btn small black" onClick={() => setCreating(true)}>
            ＋ Create an event or task
          </button>
        </div>
        {!events.length ? (
          <div className="platform-empty">
            <h3>No events yet</h3>
            <p>
              Publish the rules your agents will work under: the exact resource, the permitted work
              and how many calls each role may make.
            </p>
          </div>
        ) : (
          <div className="platform-list">
            {events.map((e) => (
              <article className="platform-row agent-card" key={e.id}>
                <h3>{e.name}</h3>
                <p>{e.description}</p>
                <p className="platform-muted">
                  {e.kind} · Ends {date(e.expires_at)}
                </p>
                <p>Resource: {e.resource}</p>
                {e.roles.map((r) => (
                  <p key={r.name}>
                    <strong>{r.name}</strong>: {r.permissions.join(', ')} · {r.max_calls} calls
                  </p>
                ))}
                <div className="platform-actions">
                  {!e.closed_at && new Date(e.expires_at) > new Date() ? (
                    <>
                      <Link className="btn black" href={`/platform/connect?event=${e.id}`}>
                        Open connection invitation
                      </Link>
                      <Button
                        className="btn"
                        onClick={async () => {
                          await navigator.clipboard
                            .writeText(`${window.location.origin}/platform/connect?event=${e.id}`)
                            .then(() => {
                              setCopied(e.id);
                              setError('');
                            })
                            .catch(() =>
                              setError('Copy the invitation URL from the link instead.'),
                            );
                        }}
                      >
                        {copied === e.id ? 'Invitation copied' : 'Copy invitation'}
                      </Button>
                      <Button
                        className="btn danger"
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `Close ${e.name}? Connected agents lose access now, and a closed event can't be reopened.`,
                            )
                          )
                            return;
                          try {
                            value(await platformWrite(`/events/${e.id}/close`, 'organization'));
                            await load();
                          } catch (err) {
                            setError(errorText(err));
                          }
                        }}
                      >
                        Close event and stop access
                      </Button>
                    </>
                  ) : (
                    <span>Closed or expired</span>
                  )}
                </div>
                <IntegrationKit event={e} api={apiOrigin} />
              </article>
            ))}
          </div>
        )}
        <Dialog title="Create an event or task" open={creating} onClose={() => setCreating(false)}>
          <CreateEvent
            done={async () => {
              setCreating(false);
              await load();
            }}
          />
        </Dialog>
      </section>
      <Connections items={connections} audience="organization" refresh={load} />
      <Activity items={activity} />
    </>
  );
}
function CreateEvent({ done }: { done: () => Promise<void> }) {
  const [preset, setPreset] = useState<'read' | 'research'>('read'),
    [roles, setRoles] = useState([
      { name: 'Researcher', permissions: 'tasks:read', max_calls: 20 },
    ]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    setBusy(true);
    setError('');
    try {
      value(
        await platformWrite('/events', 'organization', {
          name: f.get('name'),
          description: f.get('description'),
          kind: f.get('kind'),
          resource: f.get('resource'),
          expires_at: new Date(String(f.get('expires_at'))).toISOString(),
          ...(f.get('redirect_uri') ? { redirect_uri: f.get('redirect_uri') } : {}),
          roles: roles.map((r) => ({
            ...r,
            permissions: r.permissions
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          })),
        }),
      );
      form.reset();
      await done();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <p>Published rules cannot be expanded. Create a new event when permissions change.</p>
      <label className="event-preset">
        Starting workflow
        <select
          value={preset}
          onChange={(e) => {
            const next = e.target.value as 'read' | 'research';
            setPreset(next);
            setRoles([
              {
                name: 'Researcher',
                permissions: next === 'research' ? 'research:run' : 'tasks:read',
                max_calls: 20,
              },
            ]);
          }}
        >
          <option value="read">Read a protected event resource</option>
          <option value="research">Run public repository research</option>
        </select>
      </label>
      <p>
        {preset === 'research'
          ? 'Owners approve a managed agent to research one public GitHub repository. Each new job uses one authorized call.'
          : 'Owners approve access to the resource your server protects.'}
      </p>
      <form key={preset} className="platform-form" onSubmit={submit}>
        <label>
          Name
          <input name="name" required maxLength={120} defaultValue="Research workspace" />
        </label>
        <label>
          Type
          <select name="kind">
            <option value="hackathon">Hackathon</option>
            <option value="task">Task</option>
            <option value="event">Event</option>
          </select>
        </label>
        <label>
          Rules and purpose
          <textarea
            name="description"
            required
            maxLength={2000}
            defaultValue={
              preset === 'research'
                ? 'Run bounded research against this public repository. No repository writes or wallet transactions.'
                : 'Read the shared research brief. No write access or wallet transactions.'
            }
          />
        </label>
        <label>
          Exact resource identifier
          <input
            name="resource"
            required
            placeholder={
              preset === 'research' ? 'github:owner/repository' : 'hackathon:summer-2026'
            }
            maxLength={512}
            defaultValue={preset === 'research' ? '' : 'demo:research'}
            pattern={preset === 'research' ? 'github:[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+' : undefined}
          />
        </label>
        <label>
          Access ends (your local time)
          <input name="expires_at" type="datetime-local" required />
        </label>
        <label>
          Integration callback URL (optional)
          <input
            name="redirect_uri"
            type="url"
            placeholder="https://your-app.example/connect/callback"
          />
        </label>
        {roles.map((r, i) => (
          <fieldset key={i}>
            <legend>Role {i + 1}</legend>
            <label>
              Role name
              <input
                value={r.name}
                required
                onChange={(e) =>
                  setRoles(roles.map((a, j) => (i === j ? { ...a, name: e.target.value } : a)))
                }
              />
            </label>
            <label>
              Permissions (comma separated)
              <input
                value={r.permissions}
                required
                onChange={(e) =>
                  setRoles(
                    roles.map((a, j) => (i === j ? { ...a, permissions: e.target.value } : a)),
                  )
                }
              />
            </label>
            <label>
              Maximum authorized calls
              <input
                type="number"
                min={1}
                max={1000000}
                required
                value={r.max_calls}
                onChange={(e) =>
                  setRoles(
                    roles.map((a, j) =>
                      i === j ? { ...a, max_calls: Number(e.target.value) } : a,
                    ),
                  )
                }
              />
            </label>
            {roles.length > 1 && (
              <button
                type="button"
                className="btn small danger"
                onClick={() => setRoles(roles.filter((_, j) => j !== i))}
              >
                Remove role
              </button>
            )}
          </fieldset>
        ))}
        <button
          type="button"
          className="btn small"
          disabled={roles.length >= 12}
          onClick={() =>
            setRoles([...roles, { name: '', permissions: 'tasks:read', max_calls: 100 }])
          }
        >
          ＋ Add a role
        </button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Publishing…' : 'Publish event rules'}
        </Button>
        <Notice text={error} error />
      </form>
    </div>
  );
}
function Connections({
  items,
  audience,
  refresh,
}: {
  items: PlatformConnection[];
  audience: 'owner' | 'organization';
  refresh: () => Promise<void>;
}) {
  const [error, setError] = useState(''),
    [credential, setCredential] = useState<{
      access_token: string;
      connection_id: string;
      expires_at: string;
    } | null>(null);
  const action = async (path: string, body?: unknown) => {
    setError('');
    try {
      value(await platformWrite(path, audience, body));
      await refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <section className="platform-section">
      <h2>Connections and usage</h2>
      <p>
        Revoking stops future access through this connection. It cannot recall completed work or
        remove independent access.
      </p>
      <p className="platform-muted">
        Counts are authorized operation reservations, not completed tasks or model tokens. Services
        must enforce Leash decisions before executing work.
      </p>
      <Notice text={error} error />
      {credential && (
        <div className="platform-note">
          <p>
            Connection credential. Share securely with this agent’s runtime; never put it in
            prompts. Expires {date(credential.expires_at)}.
          </p>
          <pre className="platform-code">{credential.access_token}</pre>
          <p>Connection: {credential.connection_id}</p>
          <Button className="btn small" onClick={() => setCredential(null)}>
            Hide credential
          </Button>
        </div>
      )}
      {!items.length ? (
        <p>No connections yet. An owner must approve an event invitation first.</p>
      ) : (
        items.map((c) => (
          <article className="platform-row agent-card" key={c.id}>
            <h3>
              {c.agent_name} / {c.event_name}
            </h3>
            <p>
              {c.organization_name} · {c.role} · {c.active ? 'Active' : 'Inactive'}
            </p>
            <ul className="platform-permissions">
              {c.permissions.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <p>Resource: {c.resource}</p>
            <p>
              {c.used_calls} of {c.max_calls} authorized calls · Expires {date(c.expires_at)}
            </p>
            <progress
              value={c.used_calls}
              max={Math.max(c.max_calls, c.used_calls)}
              aria-label={`${c.agent_name} usage`}
            />
            <p className="platform-muted">Connection {c.id}</p>
            {audience === 'owner' && canPair(c) && <PairCode id={c.id} />}
            {!c.revoked_at && (
              <>
                <div className="platform-actions">
                  {c.active && audience === 'owner' && (
                    <Button
                      onClick={async () => {
                        try {
                          setCredential(
                            value(await platformWrite(`/owner/connections/${c.id}/token`, 'owner')),
                          );
                        } catch (e) {
                          setError(errorText(e));
                        }
                      }}
                    >
                      Issue one-hour agent credential
                    </Button>
                  )}
                  <Button
                    className="btn danger"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Revoke ${c.agent_name}'s access to ${c.event_name}? It stops working now and can't be restored; a new approval is needed.`,
                        )
                      )
                        void action(`/${audience}/connections/${c.id}/revoke`);
                    }}
                  >
                    Revoke connection
                  </Button>
                </div>
                {c.active && audience === 'owner' && (
                  <form
                    className="platform-limit"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void action(`/owner/connections/${c.id}/limit`, {
                        max_calls: Number(f.get('limit')),
                      });
                    }}
                  >
                    <label>
                      Lower total call limit
                      <input
                        name="limit"
                        type="number"
                        min={1}
                        max={c.max_calls}
                        defaultValue={c.max_calls}
                        required
                      />
                    </label>
                    <Button className="btn" type="submit">
                      Save lower limit
                    </Button>
                  </form>
                )}
              </>
            )}
          </article>
        ))
      )}
    </section>
  );
}
function Activity({ items }: { items: PlatformDecision[] }) {
  return (
    <section className="platform-section">
      <h2>Authorization history</h2>
      <p className="platform-muted">
        Latest 200 decisions for your connections. No prompts, credentials or private task content
        are stored here.
      </p>
      {!items.length ? (
        <p>No authorization decisions recorded yet.</p>
      ) : (
        items.map((a) => (
          <article className="platform-row" key={a.id}>
            <strong>
              {a.allowed ? 'Allowed' : 'Denied'}: {a.action}
            </strong>
            <p>
              {a.resource} · {a.reason.replaceAll('_', ' ')} · {date(a.created_at)}
            </p>
            <span className="platform-muted">Connection {a.connection_id}</span>
          </article>
        ))
      )}
    </section>
  );
}
export function ConnectionPage({ eventId, sessionId }: { eventId: string; sessionId: string }) {
  return (
    <WalletProviders>
      <Connect eventId={eventId} sessionId={sessionId} />
    </WalletProviders>
  );
}
function Connect({ eventId, sessionId }: { eventId: string; sessionId: string }) {
  const [event, setEvent] = useState<PlatformEvent | null>(null),
    [role, setRole] = useState(''),
    [error, setError] = useState(''),
    [callback, setCallback] = useState('');
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        if (sessionId) {
          const s = value<{ event: PlatformEvent; role: string; redirect_uri: string }>(
            await platformRead(`/connect-sessions/${sessionId}`, 'public'),
          );
          if (current) {
            setEvent(s.event);
            setRole(s.role);
            setCallback(s.redirect_uri);
          }
        } else {
          const e = value<PlatformEvent>(await platformRead(`/events/${eventId}`, 'public'));
          if (current) {
            setEvent(e);
            setRole(e.roles[0]?.name ?? '');
          }
        }
      } catch (e) {
        if (current) setError(errorText(e));
      }
    })();
    return () => {
      current = false;
    };
  }, [eventId, sessionId]);
  return (
    <main className="platform platform-consent">
      <Link href="/platform">Your agent workspace</Link>
      <h1>Connect your agent.</h1>
      <Notice text={error} error />
      {event ? (
        <>
          <p>
            <strong>{event.organization_name}</strong> invites your agent to{' '}
            <strong>{event.name}</strong>.
          </p>
          <p>{event.description}</p>
          {event.closed_at || new Date(event.expires_at) <= new Date() ? (
            <Notice text="This event has closed. No new connection can be approved." error />
          ) : (
            <OwnerBoundary invite={sessionId ? 'session=' + sessionId : 'event=' + eventId}>
              {() => (
                <Consent
                  event={event}
                  initialRole={role}
                  sessionId={sessionId}
                  callback={callback}
                />
              )}
            </OwnerBoundary>
          )}
        </>
      ) : (
        !error && <p role="status">Loading the organization’s request…</p>
      )}
    </main>
  );
}
function Consent({
  event,
  initialRole,
  sessionId,
  callback,
}: {
  event: PlatformEvent;
  initialRole: string;
  sessionId: string;
  callback: string;
}) {
  const [agents, setAgents] = useState<PlatformAgent[]>([]),
    [agent, setAgent] = useState(''),
    [role, setRole] = useState(initialRole),
    [limit, setLimit] = useState(event.roles.find((r) => r.name === initialRole)?.max_calls ?? 1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [loadingAgents, setLoadingAgents] = useState(true),
    [complete, setComplete] = useState(false);
  const policy = event.roles.find((r) => r.name === role);
  const loadAgents = useCallback(async () => {
    setLoadingAgents(true);
    setError('');
    try {
      const r = await platformRead('/agents', 'owner');
      const a = value<{ items: PlatformAgent[] }>(r).items.filter((a) => !a.disabled_at);
      setAgents(a);
      setAgent(a[0]?.id ?? '');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoadingAgents(false);
    }
  }, []);
  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);
  if (complete)
    return (
      <div className="platform-panel">
        <h2>Agent connected.</h2>
        <p>
          The organization can see this connection. You can inspect usage, issue a credential or
          revoke access from your workspace.
        </p>
        <p>
          Next, open the receiving app and start the approved task. A connection does not start work
          automatically.
        </p>
        <Link className="btn black" href="/platform">
          Manage connection
        </Link>
      </div>
    );
  return (
    <section className="platform-panel">
      <h2>Review access</h2>
      <p>
        onleash controls actions through this integration. The assistant may have separate access
        elsewhere.
      </p>
      <Notice text={error} error />
      {loadingAgents ? (
        <p role="status">Loading your agents…</p>
      ) : !agents.length && error ? (
        <Button onClick={() => void loadAgents()}>Retry loading agents</Button>
      ) : !agents.length ? (
        <p>
          You need a registered agent before approving.{' '}
          <Link href="/platform">Register one in your workspace</Link>, then return to this
          invitation.
        </p>
      ) : (
        <form
          className="platform-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              const r = value<{ connection_id: string; redirect_to?: string }>(
                await platformWrite('/connections', 'owner', {
                  event_id: event.id,
                  agent_id: agent,
                  role,
                  max_calls: limit,
                  consent: true,
                  ...(sessionId ? { session_id: sessionId } : {}),
                }),
              );
              if (r.redirect_to) {
                const target = new URL(r.redirect_to),
                  registered = new URL(callback);
                if (target.origin !== registered.origin || target.pathname !== registered.pathname)
                  throw Error(
                    'Unexpected callback. Open your workspace to inspect the connection.',
                  );
                window.location.assign(r.redirect_to);
              } else setComplete(true);
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Agent
            <select value={agent} onChange={(e) => setAgent(e.target.value)}>
              {agents.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Role
            <select
              value={role}
              disabled={Boolean(sessionId)}
              onChange={(e) => {
                setRole(e.target.value);
                setLimit(event.roles.find((r) => r.name === e.target.value)?.max_calls ?? 1);
              }}
            >
              {event.roles.map((r) => (
                <option key={r.name}>{r.name}</option>
              ))}
            </select>
          </label>
          <dl>
            <dt>Organization</dt>
            <dd>{event.organization_name}</dd>
            <dt>Resource</dt>
            <dd>{event.resource}</dd>
            <dt>Access ends</dt>
            <dd>{date(event.expires_at)}</dd>
            <dt>Permissions</dt>
            <dd>
              <ul className="platform-permissions">
                {policy?.permissions.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </dd>
            {callback && (
              <>
                <dt>Return to</dt>
                <dd>{callback}</dd>
              </>
            )}
          </dl>
          <label>
            Your maximum authorized calls
            <input
              type="number"
              min={1}
              max={policy?.max_calls ?? 1}
              required
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            />
          </label>
          <p>
            The organization receives your agent’s name, endpoint, public key, connection ID,
            approved role and decision history for this event. Granted GitHub reads can run
            automatically through the app’s installation. Publishing a comment requires your
            separate approval. You can revoke future access at any time. This does not authorize
            wallet transactions.
          </p>
          <div className="platform-actions">
            <Button type="submit" disabled={busy || !agent}>
              {busy ? 'Connecting…' : 'Approve and connect agent'}
            </Button>
            <Link href="/platform">Decline and return</Link>
          </div>
        </form>
      )}
    </section>
  );
}
