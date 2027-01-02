'use client';
import { notifyWorkspaceChange, workspaceChangeKey } from './workspace-change';
import { WorkspaceNotifications } from './workspace-notifications';
import { UsageTrends } from './usage-trends';
import { Rise } from '../rise';
import { Logo } from '../chrome';
import '../invitation-base.css';
import './invitation.css';
import { Passkey } from '../auth/passkey';
import Link from 'next/link';
import { AccountSecurity, SignInStatus } from '../auth/account-security';
import { Effect, State, walletError } from '../../features/agents/status';
import { EmergencyPause, PairingGuide } from '../../features/agents/controls';
import { ConnectionCard } from '../../features/agents/connection-card';
import { invitationPath, refusalFor } from '../../features/agents/invitation';
import { Inbox, AgentProfile } from '../../features/agents/dashboard';
import { ActionReviews } from '../../features/agents/action-reviews';
import { DeskBar, Scene } from '../../features/agents/desk';
import { Waiting } from '../../features/agents/waiting';
import { GithubButton } from '../auth/github-button';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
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
import { WebsiteDesk } from './website-desk';
import { ManagedAgent, OwnedOrganizations, OwnerJobs, ServiceReadiness } from './managed-workspace';
import {
  ownerChallenge,
  ownerSignIn,
  organizationSignIn,
  workspaceSnapshot,
  ownerOverview,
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
          {connector?.name ? ` · ${connector.name}` : ''}{' '}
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
  const [rendered, setRendered] = useState(open);
  useEffect(() => {
    wanted.current = open;
    const d = ref.current;
    if (!d) return;
    if (open) {
      setRendered(true);
      if (!d.open) d.showModal();
      return;
    }
    if (d.open) d.close();
    const timer = window.setTimeout(() => setRendered(false), 180);
    return () => window.clearTimeout(timer);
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
      {(open || rendered) && (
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
function WalletLogin({ done, invite }: { done: () => Promise<void>; invite: string }) {
  const { address } = useAccount(),
    { openConnectModal } = useConnectModal(),
    { signMessageAsync } = useSignMessage();
  const [phase, setPhase] = useState(''),
    [error, setError] = useState('');
  const busy = !!phase;
  return (
    <div className="platform-panel desk-login">
      <h2>
        <Rise>Sign in</Rise>
      </h2>
      <GithubButton invite={invite} />
      <Passkey login={done} />
      <details className="desk-wallet">
        <summary>Already use a wallet?</summary>
        <p>Signature only · No gas or spending access.</p>
        <WalletStatus />
        <div className="platform-actions">
          <button
            type="button"
            className={'btn' + (address ? '' : ' black')}
            disabled={!openConnectModal || busy}
            title={
              busy
                ? 'Finish signing first'
                : !openConnectModal
                  ? 'Loading wallet options'
                  : undefined
            }
            onClick={() => openConnectModal?.()}
          >
            {address ? 'Change wallet' : 'Connect wallet'}
          </button>
          {address && (
            <Button
              disabled={busy}
              onClick={async () => {
                setPhase('Preparing signature…');
                setError('');
                let signing = false;
                try {
                  const start = await ownerChallenge(address);
                  if (!start.ok) {
                    setError(start.error);
                    return;
                  }
                  const challenge = value<{ challenge_id: string; message: string }>(start);
                  signing = true;
                  setPhase('Awaiting wallet…');
                  const signature = await signMessageAsync({ message: challenge.message });
                  signing = false;
                  setPhase('Verifying signature…');
                  const verified = await ownerSignIn(challenge.challenge_id, signature);
                  if (!verified.ok) {
                    setError(verified.error);
                    return;
                  }
                  await done();
                } catch (e) {
                  setError(
                    signing
                      ? walletError(e)
                      : 'Could not reach the sign-in service. Check your connection and reload the page.',
                  );
                } finally {
                  setPhase('');
                }
              }}
            >
              {phase ? <State tone="busy">{phase}</State> : error ? 'Retry' : 'Sign in'}
            </Button>
          )}
        </div>
        <Notice text={error} error />
      </details>
      <Link className="desk-inline" href="/help">
        Help and recovery
      </Link>
    </div>
  );
}
function OwnerBoundary({
  children,
  signedIn,
  landing = false,
  invite = '',
}: {
  /** From the session cookie. A signed-out visitor sees the sign-in options straight away. */
  signedIn: boolean;
  landing?: boolean;
  invite?: string;
  children: (owner: string, signOut: () => Promise<void>) => ReactNode;
}) {
  const [owner, setOwner] = useState(''),
    [checking, setChecking] = useState(signedIn);
  const load = useCallback(async () => {
    try {
      const r = await platformRead('/me', 'owner');
      setOwner(r.ok ? value<{ owner: string }>(r).owner : '');
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <>
      {!checking && <SignInStatus signedIn={!!owner} />}
      {checking ? (
        landing ? (
          <div className="desk-body">
            <Waiting label="Checking your session…" tall />
          </div>
        ) : (
          <Waiting label="Checking your session…" />
        )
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
              <Rise>Your agents,</Rise>
              <br />
              <em>
                <Rise>your authority.</Rise>
              </em>
            </h1>
            <p>Review requests and control agent access.</p>
            <Scene />
          </section>
          <div className="desk-entry">
            <WalletLogin invite={invite} done={load} />
            <Link className="desk-demo" href="/demo">
              <span>
                Try the guided demo<small>Sample data · No sign-in required</small>
              </span>
              <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>
      ) : (
        <WalletLogin invite={invite} done={load} />
      )}
    </>
  );
}
type SessionProps = { apiOrigin: string; signedIn: boolean };
export function PlatformWorkspace(props: SessionProps) {
  return (
    <WalletProviders>
      <Workspace {...props} />
    </WalletProviders>
  );
}
function Workspace({ apiOrigin, signedIn }: SessionProps) {
  const [tab, setTab] = useState<'owner' | 'organization'>('owner');
  return (
    <main className="platform desk">
      <DeskBar>
        <Link href="/platform/work">Website jobs</Link>
        <button onClick={() => setTab(tab === 'owner' ? 'organization' : 'owner')}>
          {tab === 'owner' ? 'For organizations' : 'For agent owners'}
        </button>
      </DeskBar>
      {tab === 'owner' ? (
        <OwnerBoundary landing signedIn={signedIn}>
          {(owner, signOut) => <OwnerWorkspace key={owner} owner={owner} signOut={signOut} />}
        </OwnerBoundary>
      ) : (
        <div className="desk-body">
          <h1>
            <Rise>Organizations</Rise>
          </h1>
          <OrganizationWorkspace apiOrigin={apiOrigin} signedIn ownerSignedIn />
        </div>
      )}
    </main>
  );
}
const sections = [
  'Home',
  'Agents',
  'Approvals',
  'Activity',
  'Settings',
  'Workspaces',
  'Developer tools',
];
const routes = [
  'owner-home',
  'agents',
  'approvals',
  'activity',
  'settings',
  'workspaces',
  'developers',
];
function OwnerNotices({
  revision,
  view,
  open,
}: {
  revision: number;
  view: number;
  open: () => void;
}) {
  type Counts = { pending: number; unresolved: number };
  const [counts, setCounts] = useState<Counts>();
  useEffect(() => {
    let active = true;
    let timer: number;
    async function update(initial = false) {
      try {
        if (!initial && document.hidden) return;
        const response = await platformRead('/owner/action-reviews?summary=true', 'owner');
        if (!active) return;
        const next = value<Counts>(response);
        if (!Number.isSafeInteger(next.pending) || !Number.isSafeInteger(next.unresolved))
          throw Error('Invalid counts');
        setCounts(next);
      } catch {
        if (active) setCounts(undefined);
      } finally {
        if (active) timer = window.setTimeout(() => void update(), 30000);
      }
    }
    void update(true);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [revision, view]);
  return (
    <div role="status" aria-atomic="true">
      {counts && (counts.pending > 0 || counts.unresolved > 0) && (
        <div className="platform-actions">
          {counts.pending > 0 && (
            <a className="desk-inline" href="#approvals" tabIndex={0} onClick={open}>
              {counts.pending} {counts.pending === 1 ? 'request needs' : 'requests need'} approval
            </a>
          )}
          {counts.unresolved > 0 && (
            <a className="desk-inline" href="#reviews">
              {counts.unresolved} unresolved {counts.unresolved === 1 ? 'action' : 'actions'}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
function OwnerWorkspace({ owner, signOut }: { owner: string; signOut: () => Promise<void> }) {
  const [created, setCreated] = useState('');
  const [agents, setAgents] = useState<PlatformAgent[]>([]),
    [connections, setConnections] = useState<PlatformConnection[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    // Panels stay on screen while they refresh; only the first load has nothing to show.
    [ready, setReady] = useState(false),
    [refreshes, setRefreshes] = useState(0),
    [dialog, setDialog] = useState<'managed' | 'register' | null>(null);
  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      const { agents: a, connections: c } = await ownerOverview();
      setAgents(value<{ items: PlatformAgent[] }>(a).items);
      setConnections(value<{ items: PlatformConnection[] }>(c).items);
      setReady(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  const refresh = useCallback(async () => {
    await load();
    setRefreshes((n) => n + 1);
  }, [load]);
  useEffect(() => {
    void load();
  }, [load]);
  const [revision, setRevision] = useState(0);
  const refreshNotices = () => setRevision((previous) => previous + 1);
  const [inboxVersion, setInboxVersion] = useState(0);
  const [reviewsFirst, setReviewsFirst] = useState(false);
  const [view, setView] = useState(0);
  useEffect(() => {
    function navigate() {
      const index = window.location.hash.startsWith('#invite=')
        ? routes.indexOf('workspaces')
        : routes.indexOf(window.location.hash.slice(1));
      const reviews = window.location.hash === '#reviews';
      setReviewsFirst(reviews);
      setView(reviews ? 2 : Math.max(0, index));
      window.scrollTo(0, 0);
    }
    navigate();
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const home = view === 0;
  async function registered(id: string) {
    setDialog(null);
    setCreated(id);
    await refresh();
    window.location.hash = 'agents';
  }
  return (
    <div className="desk-body">
      <nav className="desk-nav" aria-label="Owner workspace">
        {sections.slice(0, routes.indexOf('developers')).map((name, i) => (
          <a key={name} href={'#' + routes[i]} aria-current={i === view ? 'page' : undefined}>
            {name}
          </a>
        ))}
      </nav>
      <div className="desk-heading" key={`heading-${view}`}>
        <div>
          <h1>
            <Rise>{home ? 'Your workspace' : sections[view]!}</Rise>
          </h1>
          {home && (
            <p>
              {ready
                ? `${agents.length} ${agents.length === 1 ? 'agent' : 'agents'} · ${
                    connections.filter((c) => c.active).length
                  } active connections`
                : loading
                  ? 'Loading your agents…'
                  : 'Agents unavailable'}
            </p>
          )}
        </div>
        <Scene section={view} />
      </div>
      <div className="platform-account">
        <div className="platform-account-who">
          <span className="platform-account-label">Signed in as</span>
          <code title={owner}>{short(owner)}</code>
          {isAddress(owner) && <WalletStatus owner={owner} />}
        </div>
        <div className="platform-account-actions">
          <Link className="btn small" href="/help">
            Help
          </Link>
          <button
            type="button"
            className="btn small steady"
            disabled={loading}
            onClick={() => void refresh()}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          {!!agents.length && <EmergencyPause refresh={refresh} />}
          <button type="button" className="btn small black" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
      <Notice text={error} error />
      <OwnerNotices
        revision={revision + refreshes}
        view={view}
        open={() => {
          if (view === 2) setInboxVersion((v) => v + 1);
        }}
      />
      <div key={`panel-${view}`} className={(home ? 'desk-overview ' : '') + 'desk-panel-view'}>
        {view === 2 && reviewsFirst && (
          <ActionReviews version={refreshes} onResolution={refreshNotices} />
        )}
        {(home || view === 2 || view === 3) && (
          <Inbox
            key={view + '-' + inboxVersion}
            version={refreshes}
            outcomes={view === 3}
            onDecision={refreshNotices}
          />
        )}
        {view === 2 && !reviewsFirst && (
          <ActionReviews version={refreshes} onResolution={refreshNotices} />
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
                    Create research agent
                  </button>
                  {!home && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setDialog('register')}
                    >
                      Register agent
                    </button>
                  )}
                </div>
              </div>
              {view === 1 && (
                <>
                  {created && agents.some((a) => a.id === created) && (
                    <InvitationEntry
                      agent={agents.find((a) => a.id === created)!}
                      dismiss={() => setCreated('')}
                    />
                  )}
                  <PairingGuide />
                </>
              )}
              {!ready ? (
                loading && <Waiting label="Loading agents…" />
              ) : !agents.length ? (
                <div className="platform-empty">
                  <img src="/art/pass.webp" alt="" width="76" height="92" />
                  <h3>No agents yet</h3>
                  <p>
                    {home
                      ? 'Create a research agent, then open a workspace invitation to choose its permissions.'
                      : 'Create a research agent or register an external agent with a signing key.'}
                  </p>
                  <a className="desk-inline" href={home ? '#agents' : '/demo'}>
                    {home ? 'Explore agent setup' : 'Try the guided demo'} ↗
                  </a>
                </div>
              ) : (
                <div className="agent-cards">
                  {agents.map((a) => (
                    <article className="platform-row agent-card scope-card" key={a.id}>
                      <AgentProfile agent={a} connections={connections} refresh={refresh} />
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
                <ManagedAgent onRegister={() => setDialog('register')} done={registered} />
              </Dialog>
              <Dialog
                title="Register external agent"
                open={dialog === 'register'}
                onClose={() => setDialog(null)}
              >
                <RegisterAgent done={registered} />
              </Dialog>
            </section>
          </>
        )}
      </div>
      {view === 1 && ready && (
        <Connections items={connections} audience="owner" refresh={refresh} />
      )}
      {view === 3 && (
        <>
          <OwnerJobs version={refreshes} />
          <OwnerActivity version={refreshes} />
        </>
      )}
      {view === 4 && <AccountSecurity />}
      {view === routes.indexOf('workspaces') && (
        <>
          <a className="desk-inline" href="#developers">
            Developer tools
          </a>
          <OwnedOrganizations />
        </>
      )}
      {view === routes.indexOf('developers') && (
        <>
          <a className="desk-inline" href="#workspaces">
            Manage workspaces
          </a>
          <ServiceReadiness />
          <PairingGuide />
          <a
            className="desk-inline"
            href="https://github.com/Samarth208P/onleash/tree/main/examples/integrations"
          >
            Integration examples
          </a>
        </>
      )}
    </div>
  );
}
function InvitationEntry({ agent, dismiss }: { agent: PlatformAgent; dismiss: () => void }) {
  const [error, setError] = useState('');
  return (
    <form
      className="platform-panel platform-form"
      onSubmit={(e) => {
        e.preventDefault();
        const link = String(new FormData(e.currentTarget).get('invitation') ?? '');
        const path = invitationPath(link, window.location.origin, agent.id);
        if (path) window.location.assign(path);
        else setError('Enter a connection invitation from this onleash site.');
      }}
    >
      <h3>Connect {agent.name} to a workspace</h3>
      <p>
        Your agent is registered. Ask the workspace manager for an event invitation. You’ll review
        access before connecting.
      </p>
      <label>
        Workspace invitation link
        <input
          type="url"
          required
          name="invitation"
          autoComplete="off"
          placeholder="https://…/platform/connect?event=…"
        />
      </label>
      <Notice text={error} error />
      <div className="platform-actions">
        <button className="btn black">Review invitation</button>
        <button type="button" className="btn" onClick={dismiss}>
          Connect later
        </button>
      </div>
    </form>
  );
}
function RegisterAgent({ done }: { done: (id: string) => Promise<void> }) {
  const challengeSummary = useRef<HTMLElement>(null);
  const [challenge, setChallenge] = useState<{ challenge_id: string; message: string } | null>(
      null,
    ),
    [signature, setSignature] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (challenge) challengeSummary.current?.focus();
  }, [challenge]);
  return (
    <div>
      <p>Ed25519 public key only. Never share private keys.</p>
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
          <Button type="submit" disabled={busy} aria-busy={busy}>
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
              const registered = value<{ id: string }>(
                await platformWrite('/agents', 'owner', {
                  challenge_id: challenge.challenge_id,
                  signature: signature.trim(),
                }),
              );
              setChallenge(null);
              setSignature('');
              await done(registered.id);
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p>Sign exact UTF-8 bytes within five minutes. Use base64url.</p>
          <details>
            <summary ref={challengeSummary} tabIndex={0}>
              Signing challenge
            </summary>
            <pre className="platform-code">{challenge.message}</pre>
          </details>
          <label>
            Agent signature
            <textarea required value={signature} onChange={(e) => setSignature(e.target.value)} />
          </label>
          <Button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? 'Verifying…' : error ? 'Retry' : 'Verify and register'}
          </Button>
          <button type="button" className="btn" onClick={() => setChallenge(null)}>
            Start again
          </button>
        </form>
      )}
      <Notice text={error} error />
    </div>
  );
}
export function OrganizationWorkspace({
  apiOrigin,
  signedIn,
  ownerSignedIn,
}: SessionProps & { ownerSignedIn: boolean }) {
  const revision = useRef(0);
  const [workspace, setWorkspace] = useState<
    Extract<Awaited<ReturnType<typeof workspaceSnapshot>>, { ok: true }>['workspace'] | null
  >(null);
  const [events, setEvents] = useState<PlatformEvent[]>([]),
    [connections, setConnections] = useState<PlatformConnection[]>([]),
    [activity, setActivity] = useState<PlatformDecision[]>([]),
    [closing, setClosing] = useState(''),
    [confirmClose, setConfirmClose] = useState(''),
    [loading, setLoading] = useState(false),
    [checking, setChecking] = useState(signedIn),
    [loadFailure, setLoadFailure] = useState(''),
    [disconnecting, setDisconnecting] = useState(false),
    [connecting, setConnecting] = useState(false),
    [error, setError] = useState(''),
    [key, setKey] = useState(''),
    [creating, setCreating] = useState(''),
    [copied, setCopied] = useState('');
  const load = useCallback(async () => {
    const current = ++revision.current;
    setLoading(true);
    try {
      const r = await workspaceSnapshot();
      if (current !== revision.current) return;
      if ('signedOut' in r) {
        setLoadFailure('');
        setWorkspace(null);
        setError('');
        return;
      }
      if (!r.ok) throw Error(r.error);
      setEvents(value<{ items: PlatformEvent[] }>(r.events).items);
      setConnections(value<{ items: PlatformConnection[] }>(r.connections).items);
      setActivity(value<{ items: PlatformDecision[] }>(r.activity).items);
      setWorkspace(r.workspace);
      setLoadFailure('');
      setError('');
    } catch (e) {
      if (current !== revision.current) return;
      setWorkspace(null);
      setCreating('');
      setConfirmClose('');
      setError('');
      setLoadFailure(errorText(e));
    } finally {
      if (current === revision.current) {
        setLoading(false);
        setChecking(false);
      }
    }
  }, []);
  useEffect(() => {
    void load();
    function switched(event: StorageEvent) {
      if (event.key !== workspaceChangeKey) return;
      setKey('');
      setCreating('');
      setConfirmClose('');
      setWorkspace(null);
      setChecking(true);
      void load();
    }
    window.addEventListener('storage', switched);
    return () => window.removeEventListener('storage', switched);
  }, [load]);
  async function disconnect() {
    setDisconnecting(true);
    setError('');
    try {
      await platformSignOut('organization');
      ++revision.current;
      setWorkspace(null);
      setCreating('');
      setConfirmClose('');
      setKey('');
      setLoadFailure('');
      setChecking(false);
      setLoading(false);
      notifyWorkspaceChange();
    } catch {
      setError('Could not confirm disconnection. Refresh this page and try again.');
    } finally {
      setDisconnecting(false);
    }
  }
  const disconnectButton = (
    <button
      type="button"
      className="btn small black"
      disabled={disconnecting || loading}
      onClick={() => void disconnect()}
    >
      {disconnecting ? 'Disconnecting…' : 'Disconnect organization'}
    </button>
  );
  if (checking && !workspace) return <Waiting label="Checking organization access…" tall />;
  if (!workspace && loadFailure)
    return (
      <section className="platform-panel flow">
        <h2>Couldn’t load your workspace</h2>
        <p role="alert">{loadFailure}</p>
        <p>
          Retry with your current session. If it expired, disconnect and open your existing
          organization again.
        </p>
        <div className="platform-account-actions">
          <button
            type="button"
            className="btn small steady"
            disabled={loading || disconnecting}
            onClick={() => void load()}
          >
            {loading ? 'Loading…' : 'Retry workspace'}
          </button>
          {disconnectButton}
        </div>
        <Notice text={error} error />
      </section>
    );
  if (!workspace)
    return (
      <>
        <section className="platform-panel">
          <h2>Create your organization</h2>
          <p>Sign in to create a workspace, define agent permissions and get your server key.</p>
          <WalletProviders>
            <OwnerBoundary invite="organizations" signedIn={ownerSignedIn}>
              {() => <OwnedOrganizations />}
            </OwnerBoundary>
          </WalletProviders>
        </section>
        <section className="platform-panel">
          <h2>Organization key</h2>
          <p>Already have a workspace? Open it with its server key.</p>
          <form
            className="platform-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setConnecting(true);
              try {
                value(await organizationSignIn(key.trim()));
                setKey('');
                notifyWorkspaceChange();
                await load();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setConnecting(false);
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
            <Button type="submit" disabled={connecting}>
              {connecting ? 'Connecting…' : 'Open organization workspace'}
            </Button>
          </form>
          <Notice text={error} error />
        </section>
      </>
    );
  const canManage = workspace.role !== 'member';
  const canEditEvents = canManage || workspace.custom_role?.manage_events === true;
  const canReadActivity = canManage || workspace.custom_role?.read_activity === true;
  const canRevoke = canManage || workspace.custom_role?.revoke_connections === true;
  const usage = workspace.usage;
  return (
    <>
      <div className="platform-account">
        <div className="platform-account-who platform-account-state">
          <span className="wallet-dot on" aria-hidden="true" />
          <span className="platform-account-label">
            {workspace.name} · {workspace.custom_role?.name ?? workspace.role}
          </span>
          <code>{workspace.organization_id.slice(0, 8)}</code>
        </div>
        <div className="platform-account-actions">
          {canManage && (
            <Link className="btn small" href="/dashboard">
              Qualification requests
            </Link>
          )}
          <button
            type="button"
            className="btn small steady"
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          {disconnectButton}
        </div>
      </div>
      <Notice text={error} error />
      {(workspace.role === 'owner' || workspace.role === 'admin') && (
        <WebsiteDesk key={workspace.organization_id} api={apiOrigin} manage />
      )}
      {canManage && usage && (
        <section className="platform-section">
          <h2>Workspace usage</h2>
          <p>
            {usage.remaining_executions} of {usage.limits.dailyExecutions} executions left today ·{' '}
            {usage.executions} used
          </p>
          <p>
            {usage.remaining_comments} of {usage.limits.dailyComments} comments left today ·{' '}
            {usage.comments} used
          </p>
          <p>
            Each comment also uses one execution. Both limits reset on{' '}
            <time dateTime={usage.resets_at}>{usage.resets_at.slice(0, 10)} at 00:00 UTC</time>.
          </p>
          {usage.suspended ? (
            <p role="status">
              New work is suspended. You can still review history, export permitted records and
              revoke access.{' '}
              <Link className="desk-inline" href="/help">
                Contact support
              </Link>{' '}
              for a review.
            </p>
          ) : usage.remaining_executions === 0 ? (
            <p role="status">
              Daily execution limit reached. Wait for the reset before requesting new work.
            </p>
          ) : usage.remaining_comments === 0 ? (
            <p role="status">Daily comment limit reached. Reads can still run.</p>
          ) : null}
          {workspace.role === 'owner' && workspace.notifications && (
            <WorkspaceNotifications
              key={workspace.organization_id}
              workspace={workspace.organization_id}
              settings={workspace.notifications}
              refresh={load}
            />
          )}
          {workspace.trends_available && (
            <UsageTrends key={workspace.organization_id} workspace={workspace.organization_id} />
          )}
          <details>
            <summary>Workspace limits</summary>
            <p>
              {usage.members} of {usage.limits.members} members · {usage.agents} of{' '}
              {usage.limits.connectedAgents} connected agents · {usage.installations} of{' '}
              {usage.limits.installations} GitHub installations
            </p>
            <p>
              Paused agents keep their seat. Each connection allows up to{' '}
              {usage.limits.outstandingProposals} open proposals, subject to remaining calls. These
              limits do not reset daily.
            </p>
          </details>
        </section>
      )}
      <section className="platform-section">
        <div className="platform-section-head">
          <h2>Your events and tasks</h2>
          {canEditEvents && (
            <button
              type="button"
              className="btn small black"
              onClick={() => setCreating(workspace.organization_id)}
            >
              Create event
            </button>
          )}
        </div>
        {!events.length ? (
          <div className="platform-empty">
            <h3>No events yet</h3>
            <p>
              {canEditEvents
                ? 'Create an event to define what agents can access. Add your app’s callback URL to start guided sessions.'
                : 'An administrator can create an event for this workspace.'}
            </p>
          </div>
        ) : (
          <div className="platform-list">
            {events.map((e) => (
              <article className="platform-row agent-card" key={e.id}>
                <h3>{e.name}</h3>
                <details>
                  <summary>Event details</summary>
                  <p>{e.description}</p>
                </details>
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
                      {canEditEvents && (
                        <details className="scope-controls">
                          <summary>More actions</summary>
                          <Button
                            className="btn"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  window.location.origin + '/platform/connect?event=' + e.id,
                                );
                                setCopied(e.id);
                                setError('');
                                setTimeout(
                                  () => setCopied((current) => (current === e.id ? '' : current)),
                                  1500,
                                );
                              } catch {
                                setError('Copy the invitation link instead.');
                              }
                            }}
                          >
                            {copied === e.id ? (
                              <State tone="ok">✓ Copied</State>
                            ) : (
                              'Copy invitation'
                            )}
                          </Button>
                          {confirmClose === e.id ? (
                            <div className="scope-confirm">
                              <Effect target={workspace.name + ' · ' + e.name}>
                                Permanently closes this event and stops all connected agents.
                              </Effect>
                              <Button
                                className="btn"
                                disabled={!!closing}
                                onClick={() => setConfirmClose('')}
                              >
                                Cancel
                              </Button>
                              <Button
                                className="btn scope-final"
                                disabled={!!closing}
                                onClick={async () => {
                                  setClosing(e.id);
                                  setError('');
                                  try {
                                    value(
                                      await platformWrite(
                                        '/events/' + e.id + '/close',
                                        'organization',
                                      ),
                                    );
                                    setConfirmClose('');
                                    await load();
                                  } catch (err) {
                                    setError(errorText(err));
                                  } finally {
                                    setClosing('');
                                  }
                                }}
                              >
                                {closing ? 'Closing…' : 'Confirm closure'}
                              </Button>
                            </div>
                          ) : (
                            <Button
                              className="btn danger"
                              disabled={!!closing}
                              onClick={() => setConfirmClose(e.id)}
                            >
                              Close event
                            </Button>
                          )}
                        </details>
                      )}
                    </>
                  ) : (
                    <span>Closed or expired</span>
                  )}
                </div>
                {canEditEvents && !e.closed_at && new Date(e.expires_at) > new Date() && (
                  <IntegrationKit event={e} api={apiOrigin} />
                )}
              </article>
            ))}
          </div>
        )}
        {canEditEvents && (
          <Dialog
            key={workspace.organization_id}
            title="Create event"
            open={creating === workspace.organization_id}
            onClose={() => setCreating('')}
          >
            <p>
              Creating in {workspace.name} · <code>{workspace.organization_id.slice(0, 8)}</code>
            </p>
            <CreateEvent
              workspaceId={workspace.organization_id}
              done={async () => {
                setCreating('');
                await load();
              }}
            />
          </Dialog>
        )}
      </section>
      {canReadActivity && (
        <Connections
          items={connections}
          audience="organization"
          refresh={load}
          canRevoke={canRevoke}
        />
      )}
      {canReadActivity && <Activity items={activity} />}
    </>
  );
}
function CreateEvent({ done, workspaceId }: { done: () => Promise<void>; workspaceId: string }) {
  const [dirty, setDirty] = useState(false);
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
        await platformWrite(
          '/events',
          'organization',
          {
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
          },
          undefined,
          workspaceId,
        ),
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
      {dirty && <State tone="wait">Unsaved scope changes</State>}
      <label className="event-preset">
        Starting workflow
        <select
          value={preset}
          onChange={(e) => {
            const next = e.target.value as 'read' | 'research';
            setDirty(true);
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
          ? 'One public repository. Each approved job consumes one call.'
          : 'Define the actions your product will allow. Users review these requirements before connecting an agent.'}
      </p>
      <form
        key={preset}
        className="platform-form"
        onChange={() => setDirty(true)}
        onSubmit={submit}
      >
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
          disabled={busy || roles.length >= 12}
          title={roles.length >= 12 ? 'Maximum 12 roles' : undefined}
          onClick={() =>
            setRoles([...roles, { name: '', permissions: 'tasks:read', max_calls: 100 }])
          }
        >
          Add role
        </button>
        <small>
          For guided sessions, register your product’s callback before publishing. The starter uses
          /connect/callback. Changing a callback or expanding access requires new consent.
        </small>
        <Button type="submit" disabled={busy} aria-busy={busy}>
          {busy ? 'Publishing…' : error ? 'Retry' : 'Publish event rules'}
        </Button>
        <Notice text={error} error />
      </form>
    </div>
  );
}
function Connections({
  canRevoke = true,
  items,
  audience,
  refresh,
}: {
  canRevoke?: boolean;
  items: PlatformConnection[];
  audience: 'owner' | 'organization';
  refresh: () => Promise<void>;
}) {
  return (
    <section className="platform-section">
      <h2>Connections</h2>
      {!items.length ? (
        <p>No connections yet.</p>
      ) : (
        items.map((c) => (
          <ConnectionCard
            key={c.id}
            connection={c}
            audience={audience}
            refresh={refresh}
            canRevoke={canRevoke}
          />
        ))
      )}
    </section>
  );
}
function OwnerActivity({ version }: { version: number }) {
  const [items, setItems] = useState<PlatformDecision[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    platformRead('/owner/activity', 'owner')
      .then((reply) => {
        if (!active) return;
        setItems(value<{ items: PlatformDecision[] }>(reply).items);
        setError('');
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [version]);
  if (error) return <Notice text={error} error />;
  return items ? (
    <Activity items={items} />
  ) : (
    <section className="platform-section">
      <h2>Authorization history</h2>
      <Waiting label="Loading history…" />
    </section>
  );
}
function Activity({ items }: { items: PlatformDecision[] }) {
  return (
    <section className="platform-section">
      <h2>Authorization history</h2>
      <p className="platform-muted">Latest 200 decisions · Prompts and credentials excluded.</p>
      {!items.length ? (
        <p>No authorization decisions recorded yet.</p>
      ) : (
        items.map((a) => (
          <article className="platform-row" key={a.id}>
            <strong>
              <State tone={a.allowed ? 'ok' : 'blocked'}>
                {a.allowed ? 'Allowed' : 'Denied'}: {a.action}
              </State>
            </strong>
            <p>
              {a.resource} · {a.reason.replaceAll('_', ' ')} · {date(a.created_at)}
            </p>
            <details>
              <summary>Connection ID</summary>
              <code>{a.connection_id}</code>
            </details>
          </article>
        ))
      )}
    </section>
  );
}
type InvitationProps = { eventId: string; sessionId: string; signedIn: boolean };
export function ConnectionPage(props: InvitationProps) {
  return (
    <WalletProviders>
      <Connect key={props.sessionId || props.eventId} {...props} />
    </WalletProviders>
  );
}
const linkId = /^[0-9a-f-]{36}$/;
function Connect({ eventId, sessionId, signedIn }: InvitationProps) {
  const [attempt, setAttempt] = useState(0);
  const validLink = linkId.test(sessionId || eventId);
  const [event, setEvent] = useState<PlatformEvent | null>(null),
    [role, setRole] = useState(''),
    [error, setError] = useState(''),
    [callback, setCallback] = useState('');
  useEffect(() => {
    if (!validLink) {
      setError(
        'This link is incomplete. Open the full invitation link, or ask the organization to send it again.',
      );
      return;
    }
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
  }, [eventId, sessionId, validLink, attempt]);
  return (
    <>
      <main className="platform desk invitation">
        <div className="mock invite-card">
          <div className="mock-bar">
            <Link href="/" className="invite-brand">
              <span className="mock-logo">
                <Logo />
              </span>
              onleash
            </Link>
            <span className="mock-chip">{sessionId ? 'Private link' : 'Event link'}</span>
          </div>
          {event && (
            <p className="mock-eyebrow">
              <strong>{event.organization_name}</strong> invites your agent
            </p>
          )}
          <h1 className="mock-title">
            <Rise>Connect your agent.</Rise>
          </h1>
          <Notice text={error} error />
          {error && validLink && !event && (
            <Button
              onClick={() => {
                setError('');
                setAttempt((value) => value + 1);
              }}
            >
              Retry invitation
            </Button>
          )}
          {event ? (
            <>
              {event.closed_at || new Date(event.expires_at) <= new Date() ? (
                <Notice text="This event has closed. No new connection can be approved." error />
              ) : (
                <OwnerBoundary
                  signedIn={signedIn}
                  invite={sessionId ? 'session=' + sessionId : 'event=' + eventId}
                >
                  {() => (
                    <Consent
                      key={event.id}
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
            !error && <Waiting label="Loading the organization’s request…" tall />
          )}
        </div>
        <div className="invite-footer">
          <Link className="btn" href="/platform">
            Back to workspace
          </Link>
        </div>
      </main>
    </>
  );
}
function rememberAgent(id: string) {
  const url = new URL(window.location.href);
  url.hash = id ? 'agent=' + id : '';
  window.history.replaceState(window.history.state, '', url);
}

function agentCallLimit(
  event: PlatformEvent,
  role: string,
  agentId: string,
  grants: PlatformConnection[],
) {
  const roleLimit = event.roles.find((item) => item.name === role)?.max_calls ?? 1;
  const existing = grants.find((grant) => grant.agent_id === agentId);
  return Math.min(roleLimit, existing?.max_calls ?? Infinity);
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
    [connections, setConnections] = useState<PlatformConnection[]>([]),
    [agent, setAgent] = useState(''),
    [role, setRole] = useState(initialRole),
    [limit, setLimit] = useState(event.roles.find((r) => r.name === initialRole)?.max_calls ?? 1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [loadingAgents, setLoadingAgents] = useState(true),
    [complete, setComplete] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [revocations, setRevocations] = useState<Record<string, string>>({});
  const scopeId = useId();
  const confirmationId = useId();
  const confirmation = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (complete) confirmation.current?.focus();
  }, [complete]);
  const policy = event.roles.find((r) => r.name === role);
  const selected = agents.find((a) => a.id === agent);
  const existing = connections.find((c) => c.agent_id === agent);
  // An existing connection can be renewed through an app’s link, but never widened.
  const cap = agentCallLimit(event, role, agent, connections);
  const changed = role !== initialRole || limit !== cap;
  // The API refuses these. Say so before the owner reviews and approves.
  const refusal = !selected || !existing ? '' : refusalFor(existing, sessionId, role);
  // Reported by the API when access was revoked after this page loaded.
  const revoked = revocations[agent];
  const blocked =
    refusal ||
    revoked ||
    (!selected
      ? 'Select an agent'
      : !policy?.permissions.length
        ? 'Choose a role with permissions'
        : !Number.isInteger(limit) || limit < 1 || limit > cap
          ? 'Enter a valid call limit'
          : '');

  const [create, setCreate] = useState<'managed' | 'external' | null>(null);
  function chooseAgent(id: string) {
    setAgreed(false);
    setError('');
    setAgent(id);
    setLimit(agentCallLimit(event, role, id, connections));
    rememberAgent(id);
  }
  const loadAgents = useCallback(
    async (newId?: string, requestedRole = initialRole) => {
      setLoadingAgents(true);
      setAgreed(false);
      setError('');
      try {
        const overview = await ownerOverview();
        const a = value<{ items: PlatformAgent[] }>(overview.agents).items.filter(
          (a) => !a.disabled_at && !('paused_at' in a && a.paused_at),
        );
        // Without this list the owner can still continue; the API makes the final check.
        const known = overview.connections.ok
          ? value<{ items: PlatformConnection[] }>(overview.connections).items.filter(
              (c) => c.event_id === event.id,
            )
          : [];
        setAgents(a);
        setConnections(known);
        const requested = newId ?? /^#agent=([a-f0-9-]{36})$/.exec(window.location.hash)?.[1];
        const match = requested
          ? a.find((item) => item.id === requested)
          : (a.find((item) => {
              const held = known.find((c) => c.agent_id === item.id);
              return !held || !refusalFor(held, sessionId, requestedRole);
            }) ?? a[0]);
        const id = match?.id ?? '';
        setAgent(id);
        setLimit(agentCallLimit(event, requestedRole, id, known));
        if (newId && match) rememberAgent(id);
        if (requested && !match)
          setError(
            'This agent is unavailable. Select an active agent or resume it in your workspace.',
          );
      } catch (e) {
        setError(errorText(e));
      } finally {
        setLoadingAgents(false);
      }
    },
    [event, initialRole, sessionId],
  );
  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);
  async function created(id: string) {
    setCreate(null);
    await loadAgents(id, role);
  }
  const newAgent = (
    <div className="platform-actions">
      <button type="button" className="btn" onClick={() => setCreate('managed')}>
        Create research agent
      </button>
      <button type="button" className="btn" onClick={() => setCreate('external')}>
        Register external agent
      </button>
    </div>
  );
  if (complete)
    return (
      <div className="platform-panel invite-done">
        <div id={confirmationId}>
          <h2>Agent connected.</h2>
          <p>Start work in the receiving app.</p>
        </div>
        <Link
          ref={confirmation}
          aria-describedby={confirmationId}
          className="btn black"
          href="/platform#agents"
        >
          Manage connection
        </Link>
      </div>
    );
  return (
    <section className="invite-review">
      <h2 className="sr-only">Review access</h2>
      {!loadingAgents && !error && (
        <p className="mock-eyebrow" role="status">
          {selected && !refusal
            ? 'Step 2 of 2 · Review permissions'
            : 'Step 1 of 2 · Choose or create an agent'}
        </p>
      )}
      <Notice text={error} error />
      {!loadingAgents && !busy && (!error || agents.length > 0) && (
        <>
          {!agents.length && (
            <p>
              First, create a managed research agent or prove ownership of your external agent’s
              signing key. You’ll review this invitation before granting access.
            </p>
          )}
          {agents.length ? (
            <details className="invite-other">
              <summary>Use a new agent instead</summary>
              {newAgent}
            </details>
          ) : (
            newAgent
          )}
        </>
      )}
      <Dialog
        title="New research agent"
        open={create === 'managed'}
        onClose={() => setCreate(null)}
      >
        <ManagedAgent onRegister={() => setCreate('external')} done={created} />
      </Dialog>
      <Dialog
        title="Register external agent"
        open={create === 'external'}
        onClose={() => setCreate(null)}
      >
        <RegisterAgent done={created} />
      </Dialog>
      {loadingAgents ? (
        <Waiting label="Loading your agents…" tall />
      ) : !agents.length && error ? (
        <Button onClick={() => void loadAgents(undefined, role)}>Retry</Button>
      ) : !agents.length ? (
        <p>
          Already registered? <Link href="/platform#agents">Manage or resume an agent</Link>.
        </p>
      ) : (
        <form
          className="invite-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || blocked || !agreed) return;
            setBusy(true);
            setError('');
            try {
              const reply = await platformWrite('/connections', 'owner', {
                event_id: event.id,
                agent_id: agent,
                role,
                max_calls: limit,
                consent: true,
                ...(sessionId ? { session_id: sessionId } : {}),
              });
              if (!reply.ok && reply.connectionRevoked) {
                setAgreed(false);
                setRevocations((prior) => ({ ...prior, [agent]: reply.error }));
                return;
              }
              const r = value<{ connection_id: string; redirect_to?: string }>(reply);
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
          <label className="mock-row invite-field">
            <span>Agent</span>
            <select
              aria-label="Agent"
              disabled={busy}
              value={agent}
              onChange={(e) => chooseAgent(e.target.value)}
            >
              {!agent && <option value="">Select an agent</option>}
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.id.slice(0, 6)}…{a.id.slice(-4)}
                </option>
              ))}
            </select>
          </label>
          <label className="mock-row invite-field">
            <span>Role</span>
            <select
              aria-label="Role"
              value={role}
              disabled={busy || !!sessionId}
              title={sessionId ? 'Role fixed by invitation' : undefined}
              onChange={(e) => {
                setAgreed(false);
                setRole(e.target.value);
                setLimit(agentCallLimit(event, e.target.value, agent, connections));
              }}
            >
              {event.roles.map((r) => (
                <option key={r.name}>{r.name}</option>
              ))}
            </select>
          </label>
          <label className="mock-row invite-field">
            <span>Call limit</span>
            <input
              aria-label="Call limit"
              type="number"
              min={1}
              max={cap}
              required
              disabled={busy}
              value={limit || ''}
              onChange={(e) => {
                setAgreed(false);
                setLimit(Number(e.target.value));
              }}
            />
            <b aria-hidden="true">{limit === 1 ? 'call' : 'calls'}</b>
          </label>
          {changed && <State tone="wait">Review your updated access before approving</State>}
          <div className="invite-scope">
            <div id={scopeId}>
              <strong>{event.name}</strong>
              <p>{event.description}</p>
              <p>
                Resource <code>{event.resource}</code>
              </p>
              <div className="invite-permissions">
                {policy?.permissions.map((p) => (
                  <span key={p}>{p}</span>
                ))}
              </div>
              {selected && !blocked && (
                <p>
                  {selected.name} can make up to {limit} {limit === 1 ? 'call' : 'calls'} across
                  these permissions for {event.organization_name}.
                </p>
              )}
              <div>
                Expires{' '}
                <time dateTime={event.expires_at}>{new Date(event.expires_at).toUTCString()}</time>{' '}
                · No wallet access
              </div>
              <p>
                Revoking access stops new requests. It leaves completed work and posted comments in
                place.
              </p>
              {callback && (
                <p>
                  After approval, you’ll return to <strong>{new URL(callback).host}</strong>.
                </p>
              )}
              {policy?.permissions.some((p) => p === 'github:repo' || p === 'github:issue') && (
                <p>Granted GitHub reads run automatically.</p>
              )}
              {policy?.permissions.some((p) => p.startsWith('github:')) && (
                <p>
                  GitHub access stays with the installation for this repository. Replacing it
                  requires a new invitation and your approval.
                </p>
              )}
              {policy?.permissions.includes('github:comment') && (
                <p>Each comment needs separate approval.</p>
              )}
            </div>
            <details>
              <summary>Access details</summary>
              {callback && (
                <p>
                  Return address <code>{callback}</code>
                </p>
              )}
              <p>
                {selected?.name} · {selected?.id}
              </p>
              <p>Role limit · {policy?.max_calls} calls</p>
              <p>
                Shared with {event.organization_name} · Agent name, endpoint, public key, connection
                ID, role and decision history.
              </p>
            </details>
          </div>
          {refusal ? (
            <div className="platform-note invite-refusal" role="status">
              <p>
                <strong>{selected?.name}</strong> {refusal}
              </p>
              <Link href="/platform#agents">Manage connection</Link>
            </div>
          ) : (
            blocked && <small role="alert">{blocked}</small>
          )}
          <label className="mock-row mock-agree" hidden={!!refusal}>
            <input
              type="checkbox"
              aria-describedby={scopeId}
              required
              disabled={busy || !!blocked}
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <b>I approve exactly this access</b>
          </label>
          <button
            className="mock-btn"
            type="submit"
            hidden={!!refusal}
            disabled={busy || !!blocked || !agreed}
            title={blocked || (!agreed ? 'Check the approval box first' : undefined)}
          >
            {busy ? (
              <State tone="busy">Connecting…</State>
            ) : revoked ? (
              'Access revoked'
            ) : error ? (
              'Retry connection'
            ) : (
              'Approve and connect'
            )}
          </button>
          {!busy && (
            <Link className="invite-decline" href="/platform">
              Decline
            </Link>
          )}
        </form>
      )}
    </section>
  );
}
