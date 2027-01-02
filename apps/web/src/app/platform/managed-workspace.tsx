'use client';
import { notifyWorkspaceChange, workspaceChangeKey } from './workspace-change';
import { Team, JoinTeam } from './team';
import { Effect, State } from '../../features/agents/status';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlatformCapabilities, PlatformJob } from '@leash/shared';
import { activeWorkspaceId, openOwnedOrganization, platformRead, platformWrite } from './actions';

const message = (error: unknown) =>
  error instanceof Error ? error.message : 'This action could not be confirmed. Try again.';

export function ServiceReadiness() {
  const [state, setState] = useState<PlatformCapabilities | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void platformRead('/capabilities', 'public').then((reply) => {
      if (!current) return;
      if (reply.ok) setState(reply.data as PlatformCapabilities);
      else setError(reply.error);
    });
    return () => {
      current = false;
    };
  }, []);
  return (
    <details className="platform-readiness">
      <summary>Available services</summary>
      {error ? (
        <p role="alert">Configuration could not be checked. {error}</p>
      ) : state ? (
        <dl className="readiness-list">
          {[
            ['Organization creation', state.organization_signup, state.capacity === 'limited'],
            ['Managed agent creation', state.managed_agents, state.capacity === 'limited'],
            [
              'Repository research jobs',
              state.research_jobs,
              state.capacity === 'limited' || state.capacity === 'reduced',
            ],
            ['GitHub sign-in', state.github_login],
          ].map(([label, configured, paused]) => (
            <div key={String(label)}>
              <dt>{label}</dt>
              <dd>
                {paused
                  ? 'Paused until capacity recovers'
                  : configured
                    ? 'Configured'
                    : 'Setup required'}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p role="status">Checking configuration…</p>
      )}
      <p className="platform-muted">
        Signing in with GitHub does not grant access to repositories.
      </p>
    </details>
  );
}

export function ManagedAgent({
  done,
  onRegister,
}: {
  done: (id: string) => Promise<void>;
  /** Offered when managed agents are not configured. */
  onRegister?: () => void;
}) {
  const [limited, setLimited] = useState(false),
    [enabled, setEnabled] = useState<boolean | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const operation = useRef<{ key: string; body: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void platformRead('/capabilities', 'public')
      .then((r) => {
        if (!current) return;
        if (r.ok) {
          const capabilities = r.data as PlatformCapabilities;
          setLimited(capabilities.capacity === 'limited');
          setEnabled(capabilities.managed_agents);
        } else setError(r.error);
      })
      .catch(() => {
        if (current) setError('Could not load agent setup. Check your connection and try again.');
      });
    return () => {
      current = false;
    };
  }, [attempt]);
  if (enabled === null) {
    if (!error) return <p role="status">Loading agent setup…</p>;
    return (
      <div>
        <p role="alert">{error}</p>
        <button
          className="btn"
          type="button"
          onClick={() => {
            setError('');
            setAttempt((n) => n + 1);
          }}
        >
          Retry setup
        </button>
      </div>
    );
  }
  if (limited)
    return (
      <p role="status">
        Agent registration is temporarily paused. Try again later. Existing agents remain available.
      </p>
    );
  return (
    <div>
      <p>
        Onleash manages the signing key. You choose which public repository the agent can research
        when you connect it.
      </p>
      <p className="platform-muted">
        Creating an agent grants no access to your apps or private repositories.
      </p>
      {enabled === false && (
        <p role="status">
          Managed agents are unavailable right now. You can still connect an existing agent.
        </p>
      )}
      {enabled === false && onRegister ? (
        <div className="platform-actions">
          <button type="button" className="btn black" onClick={onRegister}>
            Register an external agent
          </button>
        </div>
      ) : enabled === false ? null : (
        <form
          className="platform-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            const body = { name: data.get('name'), description: data.get('description') };
            const serialized = JSON.stringify(body);
            if (operation.current?.body !== serialized)
              operation.current = { key: crypto.randomUUID(), body: serialized };
            setBusy(true);
            setError('');
            try {
              const r = await platformWrite(
                '/agents/managed',
                'owner',
                body,
                operation.current.key,
              );
              if (!r.ok) throw Error(r.error);
              operation.current = null;
              form.reset();
              await done((r.data as { id: string }).id);
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Research agent name
            <input name="name" required maxLength={120} placeholder="Repository researcher" />
          </label>
          <label>
            Description
            <textarea name="description" maxLength={1000} />
          </label>
          <button
            className="btn black"
            aria-busy={busy}
            disabled={busy || enabled !== true}
            title={
              enabled !== true
                ? 'Checking runtime availability'
                : busy
                  ? 'Creating agent'
                  : undefined
            }
          >
            {busy ? 'Creating agent…' : error ? 'Retry' : 'Create managed agent'}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

type Transfer = {
  organization_id: string;
  id: string;
  sender: string;
  recipient: string;
  expires_at: string;
};
type Organization = { organization_id: string; name: string; role: 'owner' | 'admin' | 'member' };
export function OwnedOrganizations() {
  const [activeId, setActiveId] = useState<string | null>(null);
  const revision = useRef(0);
  const [account, setAccount] = useState('');
  const [archived, setArchived] = useState<{ organization_id: string; name: string }[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [notice, setNotice] = useState('');
  const [rotate, setRotate] = useState('');
  const [items, setItems] = useState<Organization[]>([]),
    [created, setCreated] = useState<
      (Organization & { api_key: string; rotated?: boolean }) | null
    >(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const load = useCallback(async () => {
    const current = ++revision.current;
    setActiveId(null);
    const [r, active] = await Promise.all([
      platformRead('/organizations', 'owner'),
      activeWorkspaceId().catch(() => null),
    ]);
    if (current !== revision.current) return;
    if (r.ok) setActiveId(active);
    if (r.ok) {
      const data = r.data as {
        items: Organization[];
        account_id: string;
        transfers: Transfer[];
        archived: typeof archived;
      };
      setArchived(data.archived ?? []);
      setTransfers(data.transfers ?? []);
      setItems(data.items);
      setAccount(data.account_id);
    } else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
    function switched(event: StorageEvent) {
      if (event.key === workspaceChangeKey) void load();
    }
    window.addEventListener('storage', switched);
    return () => {
      ++revision.current;
      window.removeEventListener('storage', switched);
    };
  }, [load]);
  async function manage(
    org: Organization,
    action: 'offer' | 'accept' | 'cancel' | 'decline' | 'revoke' | 'rename' | 'archive',
    value?: string,
  ) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await platformWrite(
        '/organizations/' +
          org.organization_id +
          '/' +
          (action === 'archive' || action === 'rename'
            ? 'settings'
            : action === 'revoke'
              ? 'key'
              : 'transfer'),
        'owner',
        action === 'archive' || action === 'rename'
          ? { action, name: value }
          : action === 'offer'
            ? { action, account: value }
            : action === 'revoke'
              ? { action }
              : { action, id: value },
      );
      if (!r.ok) throw Error(r.error);
      setNotice(
        {
          archive: 'Workspace archived. Its team history remains available below.',
          rename: 'Workspace renamed.',
          offer: 'Ownership offered. Ask the recipient to refresh their organizations.',
          accept: 'Ownership accepted. Rotate the integration key to reconnect integrations.',
          cancel: 'Offer cancelled.',
          decline: 'Offer declined.',
          revoke: 'Key revoked. Rotate the key to reconnect integrations.',
        }[action],
      );
    } catch (e) {
      setError(message(e));
    } finally {
      await load();
      setBusy(false);
    }
  }
  const open = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      const r = await openOwnedOrganization(id);
      if (!r.ok) throw Error(r.error);
      // Reload the organization page's client session after switching organizations.
      notifyWorkspaceChange();
      window.location.assign('/platform/organizations');
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <section className="platform-section flow">
      <h2>Your organizations</h2>
      <JoinTeam account={account} reload={load} />
      <p className="platform-muted">
        Creating a workspace, changing keys and transferring ownership require a sign-in within five
        minutes.
      </p>
      <button className="btn small" disabled={busy} onClick={() => void load()}>
        Refresh organizations
      </button>
      {notice && <p role="status">{notice}</p>}
      <p>You can own up to three workspaces. Each has its own access rules and integration key.</p>

      {created && (
        <div className="platform-note">
          <h3>
            {created.rotated
              ? `New integration key for ${created.name}`
              : `${created.name} is ready`}
          </h3>
          <p>Shown once. Store server-side. Never share.</p>
          <details>
            <summary>Reveal integration key</summary>
            <pre className="platform-code">{created.api_key}</pre>
          </details>
          <button className="btn black" onClick={() => setCreated(null)}>
            Saved securely
          </button>
        </div>
      )}
      {archived.length > 0 && (
        <details>
          <summary>Archived workspaces ({archived.length})</summary>
          {archived.map((a) => (
            <Team key={a.organization_id} id={a.organization_id} name={a.name} archived />
          ))}
        </details>
      )}
      {items.map((org) => (
        <div className="platform-row flow" key={org.organization_id}>
          <strong>
            {org.name} · {org.role}
          </strong>
          <small>
            Workspace <code>{org.organization_id.slice(0, 8)}</code>
          </small>
          {activeId === org.organization_id && <span aria-current="true">Current workspace</span>}
          <div className="platform-actions">
            <button
              className="btn black"
              disabled={busy || !!created}
              onClick={() => void open(org.organization_id)}
            >
              Open {org.name}
            </button>
            {org.role === 'owner' &&
              (rotate === org.organization_id ? (
                <div className="scope-confirm">
                  <Effect target={org.name}>
                    Invalidates existing integrations and ends organization sessions.
                  </Effect>
                  <button className="btn" disabled={busy} onClick={() => setRotate('')}>
                    Cancel
                  </button>
                  <button
                    className="btn scope-final"
                    disabled={busy || !!created}
                    onClick={async () => {
                      setBusy(true);
                      setError('');
                      try {
                        const r = await platformWrite(
                          `/organizations/${org.organization_id}/key`,
                          'owner',
                        );
                        if (!r.ok) throw Error(r.error);
                        setRotate('');
                        setCreated({ ...org, ...(r.data as { api_key: string }), rotated: true });
                      } catch (e) {
                        setError(message(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {busy ? 'Rotating…' : 'Confirm rotation'}
                  </button>
                </div>
              ) : (
                <button
                  className="btn danger"
                  disabled={busy || !!created}
                  title={created ? 'Save the displayed key first' : undefined}
                  onClick={() => setRotate(org.organization_id)}
                >
                  Rotate integration key
                </button>
              ))}
          </div>
          {org.role === 'owner' && rotate !== org.organization_id && (
            <button
              className="btn danger"
              disabled={busy || !!created}
              onClick={() => {
                if (
                  window.confirm(
                    'Revoke the integration key for ' +
                      org.name +
                      ' and end workspace sessions? Integrations will stop until you rotate the key.',
                  )
                )
                  void manage(org, 'revoke');
              }}
            >
              Revoke integration key
            </button>
          )}
          {org.role === 'owner' && (
            <details key={org.name}>
              <summary>Workspace settings for {org.name}</summary>
              <form
                className="platform-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void manage(
                    org,
                    'rename',
                    String(new FormData(event.currentTarget).get('name')).trim(),
                  );
                }}
              >
                <label>
                  Workspace name
                  <input name="name" defaultValue={org.name} required maxLength={120} />
                </label>
                <button className="btn" disabled={busy || !!created}>
                  Rename workspace
                </button>
              </form>
              <p>
                Archiving ends sessions, disables integrations and stops new work. You can still
                read team history. There is no restore option.
              </p>
              <button
                className="btn danger"
                disabled={busy || !!created}
                onClick={() => {
                  if (window.prompt('Type the workspace name to archive ' + org.name) === org.name)
                    void manage(org, 'archive', org.name);
                }}
              >
                Archive workspace
              </button>
            </details>
          )}
          {transfers
            .filter((t) => t.organization_id === org.organization_id)
            .map((t) => (
              <div className="platform-note" key={t.id}>
                <h3>Ownership transfer</h3>
                <p>
                  {t.sender === account ? 'Offered to ' : 'Offered by '}
                  <code style={{ overflowWrap: 'anywhere' }}>
                    {t.sender === account ? t.recipient : t.sender}
                  </code>{' '}
                  · Expires {new Date(t.expires_at).toLocaleString()}
                </p>
                {t.sender === account ? (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => void manage(org, 'cancel', t.id)}
                  >
                    Cancel transfer
                  </button>
                ) : (
                  <>
                    <p>
                      Accepting makes you the owner and the previous owner a member. It cancels
                      their outstanding invitations and revokes the integration key and workspace
                      sessions.
                    </p>
                    <button
                      className="btn black"
                      disabled={busy || !!created}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Accept ownership of ' +
                              org.name +
                              ' and revoke its current integration key?',
                          )
                        )
                          void manage(org, 'accept', t.id);
                      }}
                    >
                      Accept ownership
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => void manage(org, 'decline', t.id)}
                    >
                      Decline transfer
                    </button>
                  </>
                )}
              </div>
            ))}
          {org.role === 'member' && (
            <p className="platform-muted">
              You can view events. Ask an admin or owner to create events or invite teammates.
            </p>
          )}
          {org.role !== 'member' && (
            <Team
              key={org.role}
              id={org.organization_id}
              name={org.name}
              {...(!busy &&
              !created &&
              org.role === 'owner' &&
              !transfers.some((t) => t.organization_id === org.organization_id)
                ? { offer: (target: string) => manage(org, 'offer', target) }
                : {})}
            />
          )}
        </div>
      ))}
      <form
        className="platform-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          setBusy(true);
          setError('');
          try {
            const r = await platformWrite('/organizations', 'owner', {
              name: new FormData(form).get('name'),
            });
            if (!r.ok) throw Error(r.error);
            setCreated(r.data as Organization & { api_key: string });
            form.reset();
            await load();
          } catch (e) {
            setError(message(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          New organization name
          <input name="name" required minLength={2} maxLength={120} />
        </label>
        <button
          className="btn black"
          aria-busy={busy}
          disabled={
            busy || Boolean(created) || items.filter((org) => org.role === 'owner').length >= 3
          }
        >
          {busy ? 'Working…' : 'Create organization'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function OwnerJobs({ version }: { version: number }) {
  const [cancelling, setCancelling] = useState('');
  const [loading, setLoading] = useState(false);
  const [jobs, setJobs] = useState<PlatformJob[]>([]),
    [error, setError] = useState('');
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await platformRead('/owner/jobs', 'owner');
      if (!r.ok) throw Error(r.error);
      setJobs((r.data as { items: PlatformJob[] }).items);
      setError('');
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, version]);
  useEffect(() => {
    if (!jobs.some((job) => job.state === 'queued' || job.state === 'running')) return;
    const timer = setTimeout(() => void load(), 5000);
    return () => clearTimeout(timer);
  }, [jobs, load]);
  return (
    <section className="platform-section">
      <div className="platform-section-head">
        <h2>Research jobs</h2>
        <button
          type="button"
          className="btn small steady"
          disabled={loading || !!cancelling}
          onClick={() => void load()}
        >
          {loading ? 'Refreshing…' : error ? 'Retry' : 'Refresh jobs'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!jobs.length ? (
        <p>Start research in the receiving app.</p>
      ) : (
        jobs.map((job) => (
          <article className="platform-row" key={job.id}>
            <h3>{job.repo}</h3>
            <p>
              <State
                tone={
                  job.state === 'queued' || job.state === 'running'
                    ? 'busy'
                    : job.error || job.state === 'cancelled'
                      ? 'blocked'
                      : 'ok'
                }
              >
                {job.state.replaceAll('_', ' ')}
              </State>{' '}
              · {new Date(job.created_at).toLocaleString()}
            </p>
            {job.error && <p>{job.error.replaceAll('_', ' ')}</p>}
            {['queued', 'running'].includes(job.state) && (
              <button
                className="btn danger"
                disabled={!!cancelling}
                title={cancelling ? 'Cancellation in progress' : undefined}
                onClick={async () => {
                  setCancelling(job.id);
                  try {
                    const r = await platformWrite('/owner/jobs/' + job.id + '/cancel', 'owner');
                    if (!r.ok) throw Error(r.error);
                    await load();
                  } catch (e) {
                    setError(message(e));
                  } finally {
                    setCancelling('');
                  }
                }}
              >
                {cancelling === job.id ? 'Cancelling…' : 'Cancel job'}
              </button>
            )}
            <details>
              <summary>Job ID</summary>
              <code>{job.id}</code>
            </details>
          </article>
        ))
      )}
    </section>
  );
}
