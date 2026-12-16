'use client';
import { useEffect, useState } from 'react';
import type { PlatformAgent, PlatformDecision, PlatformConnection } from '@leash/shared';
import { platformRead, platformWrite } from '../../app/platform/actions';
import { status, metricsPath, exportActivity, type Proposal } from './owner';
import { Rotation } from './controls';
import { Review, useClock } from './review';
import './owner.css';

async function read<T>(path: string) {
  const reply = await platformRead(path, 'owner');
  if (!reply.ok) throw Error(reply.error);
  return reply.data as T;
}
function message(reason: unknown) {
  return reason instanceof Error
    ? reason.message
    : 'Connection interrupted. Refresh to check the result.';
}

export function Inbox({ refresh }: { refresh: () => Promise<void> }) {
  const [items, setItems] = useState<Proposal[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [history, setHistory] = useState(false);
  const now = useClock();
  useEffect(() => {
    let active = true;
    read<{ items: Proposal[] }>('/actions')
      .then((result) => {
        if (active) setItems(result.items);
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const pending = items.filter((item) => status(item, now) === 'pending');
  const visible = history ? items : pending;
  async function submit(request: Proposal, decision: 'approve' | 'reject') {
    setBusy(true);
    setError('');
    try {
      const result = await platformWrite('/actions/' + request.id + '/decision', 'owner', {
        decision,
        digest: request.digest,
      });
      if (!result.ok) throw Error(result.error);
      setItems((previous) =>
        previous.map((item) => (item.id === request.id ? (result.data as Proposal) : item)),
      );
      setHistory(true);
    } catch (error) {
      setError(message(error) + ' Refresh to check the current decision before trying again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <nav className="owner-nav" aria-label="Owner workspace">
        <a href="#owner-home">Home</a>
        <a href="#agents">Agents</a>
        <a href="#approvals">Approvals {pending.length || ''}</a>
        <a href="#activity">Activity</a>
        <a href="#settings">Settings</a>
        <a href="#developers">Developer tools</a>
      </nav>
      <section className="owner-area" id="approvals">
        <div className="owner-meta">
          <h2>Approvals</h2>
          <div className="owner-tools">
            <button aria-pressed={!history} onClick={() => setHistory(false)}>
              Pending
            </button>
            <button aria-pressed={history} onClick={() => setHistory(true)}>
              All outcomes
            </button>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        {busy ? (
          <p role="status">Updating requests…</p>
        ) : (
          !visible.length &&
          !error && <p>{history ? 'No requests yet.' : 'No requests waiting for review.'}</p>
        )}
        {visible.map((request) => (
          <Review
            key={request.id}
            request={request}
            now={now}
            busy={busy || !!error}
            onDecision={(choice) => void submit(request, choice)}
          />
        ))}
        <button disabled={busy} onClick={() => void refresh()}>
          Refresh inbox
        </button>
      </section>
    </>
  );
}

type Profile = {
  fingerprint: string;
  keys: { id: string; valid_from: string; retired_at: string | null; public_key: string }[];
};
type Metrics = {
  verified_research: number;
  verified_github: number;
  unresolved: number;
  allowed: number;
  denied: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  active_connections: number;
  success_rate: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
};
type Page = { items: PlatformDecision[]; next_cursor: string | null };

function Evidence({ id, connections }: { id: string; connections: PlatformConnection[] }) {
  const root = '/agents/' + id;
  const [path, setPath] = useState(root + '/metrics?days=7');
  const [custom, setCustom] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState('');
  const [windowError, setWindowError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([read<Profile>(root), read<Page>(root + '/activity')])
      .then(([agent, result]) => {
        if (active) {
          setProfile(agent);
          setPage(result);
        }
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [root]);
  useEffect(() => {
    let active = true;
    setMetrics(null);
    setWindowError('');
    read<Metrics>(path)
      .then((value) => {
        if (active) setMetrics(value);
      })
      .catch((e) => {
        if (active) setWindowError(message(e));
      });
    return () => {
      active = false;
    };
  }, [path]);
  async function more() {
    if (!page?.next_cursor) return;
    setLoading(true);
    setError('');
    try {
      const result = await read<Page>(root + '/activity?cursor=' + page.next_cursor);
      setPage({ ...result, items: [...page.items, ...result.items] });
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  function save(format: 'json' | 'csv') {
    if (!page) return;
    const link = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([exportActivity(page.items, format)], {
        type: format === 'csv' ? 'text/csv' : 'application/json',
      }),
    );
    link.href = url;
    link.download = 'authorization-history.' + format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="owner-record">
      {error && <p role="alert">{error}</p>}
      {profile && (
        <>
          <p>Public key · SHA-256</p>
          <code>{profile.fingerprint}</code>
          <details>
            <summary>Signing key history ({profile.keys.length})</summary>
            {profile.keys.map((key) => (
              <div key={key.id}>
                <p>
                  From {new Date(key.valid_from).toLocaleString()} ·{' '}
                  {key.retired_at
                    ? 'Retired ' + new Date(key.retired_at).toLocaleString()
                    : 'Current'}
                </p>
                <code>{key.public_key}</code>
              </div>
            ))}
          </details>
        </>
      )}
      <h3>Access by connection</h3>
      {!connections.length && <p>No connections yet.</p>}
      {connections.map((c) => (
        <p key={c.id}>
          {c.organization_name} · {c.resource} · {c.active ? 'Active' : 'Inactive'} ·{' '}
          {c.permissions.join(', ')} · {c.used_calls}/{c.max_calls} calls · Ends{' '}
          {new Date(c.expires_at).toLocaleString()}
        </p>
      ))}
      <h3>Results</h3>
      <div className="owner-tools">
        {[7, 30].map((days) => (
          <button
            key={days}
            aria-pressed={!custom && path.endsWith('days=' + days)}
            onClick={() => {
              setCustom(false);
              setPath(root + '/metrics?days=' + days);
            }}
          >
            {days} days
          </button>
        ))}
        <button aria-expanded={custom} onClick={() => setCustom(true)}>
          Custom
        </button>
      </div>
      {custom && (
        <form
          className="owner-tools"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            try {
              setPath(metricsPath(id, String(fields.get('from')), String(fields.get('to'))));
              setWindowError('');
            } catch (e) {
              setWindowError(message(e));
            }
          }}
        >
          <label>
            From (UTC)
            <input required name="from" type="date" />
          </label>
          <label>
            Through (UTC)
            <input required name="to" type="date" />
          </label>
          <button>Apply</button>
        </form>
      )}
      {windowError ? (
        <p role="alert">{windowError}</p>
      ) : !metrics ? (
        <p role="status">Loading metrics…</p>
      ) : (
        <>
          <small>
            {path.includes('days=')
              ? 'Last ' + path.split('days=')[1] + ' days'
              : path.split('from=')[1]?.replace('&to=', ' until ')}{' '}
            · UTC
          </small>
          <p>
            {metrics.allowed} allowed · {metrics.denied} denied · {metrics.active_connections}{' '}
            active connections
          </p>
          <p>
            {metrics.succeeded} succeeded · {metrics.failed} failed · {metrics.cancelled} cancelled
          </p>
          <p>
            Success{' '}
            {metrics.success_rate == null
              ? 'unavailable'
              : (metrics.success_rate * 100).toFixed(1) + '%'}{' '}
            across {metrics.succeeded + metrics.failed} resolved executions.
          </p>
          <p>
            Verified in this period: {metrics.verified_research} repository checks and{' '}
            {metrics.verified_github} GitHub receipts. Currently unresolved: {metrics.unresolved}.
          </p>
          <p>
            Median {metrics.p50_ms == null ? 'unavailable' : metrics.p50_ms + ' ms'} · p95{' '}
            {metrics.p95_ms == null ? 'unavailable' : metrics.p95_ms + ' ms'} · Cost unknown
          </p>
          <small>
            Source · onleash authorization decisions, actions and research jobs. Permission alone
            does not prove completion.
          </small>
        </>
      )}
      <h3>Authorization history · All dates</h3>
      {page &&
        (!page.items.length ? (
          <p>No decisions recorded.</p>
        ) : (
          <>
            {page.items.map((item) => (
              <p key={item.id}>
                {new Date(item.created_at).toLocaleString()} · {item.allowed ? 'Allowed' : 'Denied'}{' '}
                · {item.action} · {item.reason}
              </p>
            ))}
            {page.next_cursor && (
              <button disabled={loading} onClick={() => void more()}>
                Load more
              </button>
            )}
            <p>
              Export {page.items.length} loaded decisions without resource names, reasons or
              connection IDs.
            </p>
            <div className="owner-tools">
              <button onClick={() => save('csv')}>Download CSV</button>
              <button onClick={() => save('json')}>Download JSON</button>
            </div>
          </>
        ))}
    </div>
  );
}

export function AgentProfile({
  agent,
  connections,
  refresh,
}: {
  agent: PlatformAgent & { paused_at?: string | null };
  connections: PlatformConnection[];
  refresh: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const command = agent.paused_at ? 'resume' : 'pause';
  async function control() {
    setBusy(true);
    setError('');
    try {
      const result = await platformWrite('/agents/' + agent.id + '/' + command, 'owner');
      if (!result.ok) throw Error(result.error);
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="owner-area">
      <div className="owner-tools">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close profile' : 'View profile and results'}
        </button>
        {!agent.disabled_at && (
          <button disabled={busy} onClick={() => void control()}>
            {agent.paused_at ? 'Resume agent' : 'Pause agent'}
          </button>
        )}
      </div>
      {agent.paused_at && !agent.disabled_at && (
        <p role="status">Paused across onleash connections.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {open && (
        <>
          {!agent.managed && !agent.disabled_at && <Rotation id={agent.id} refresh={refresh} />}
          <Evidence
            key={agent.public_key + agent.paused_at}
            id={agent.id}
            connections={connections.filter((c) => c.agent_id === agent.id)}
          />
        </>
      )}
    </div>
  );
}
