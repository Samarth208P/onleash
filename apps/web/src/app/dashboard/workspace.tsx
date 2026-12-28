'use client';
import { Rise } from '../rise';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  type CheckName,
  type RequestView,
  type RuntimeMetrics,
  type SignedEnvelope,
  requestStates,
} from '@leash/shared';
import {
  connectOrg,
  disconnectOrg,
  listRequests,
  createRequest,
  detail,
  metrics,
  refreshChecks,
} from '@/lib/organizer';
import { Info, notify } from '../chrome';
import { chainEvidence, evidenceLink } from '@/lib/chain-evidence';
import { Outcomes } from '../evidence/outcomes';
import { chainGuidance } from '../../lib/chain-guidance';
const names: Record<string, string> = {
  participant_action_required: 'Awaiting participant',
  provisioning: 'Processing',
  completed: 'Completed',
  action_required: 'Needs attention',
  operator_consent: 'Operator consent',
  github_access: 'GitHub read access',
  agent_wallet_control: 'Agent wallet control',
  runtime: 'Runtime reachability',
  sample_task: 'Repository summary',
  ens_binding: 'ENS binding',
  ens_resolution: 'ENS resolution',
  account_policy: 'Governed account policy',
  team_membership: 'Team membership',
};
const label = (k: string) => names[k] ?? k.replaceAll('_', ' '),
  time = (s: string) => new Date(s).toLocaleString(),
  span = (ms: number | null) =>
    ms === null
      ? 'Not yet measured'
      : ms < 1000
        ? ms + ' ms'
        : ms < 120000
          ? (ms / 1000).toFixed(1) + ' s'
          : Math.round(ms / 60000) + ' min',
  err = () => notify('The connection was interrupted. Please retry.');
function Badge({ s }: { s: string }) {
  return (
    <span
      className={
        'status ' + (s === 'action_required' ? 'no' : s === 'completed' ? 'ready' : 'wait')
      }
    >
      {label(s)}
    </span>
  );
}
function Connect({ done, open = false }: { done: () => void; open?: boolean }) {
  const [key, set] = useState(''),
    [busy, wait] = useState(false);
  return (
    <details className="connection" open={open || undefined}>
      <summary>Workspace connection</summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          try {
            const r = await connectOrg(key);
            if (!r.ok) notify(r.error);
            else {
              set('');
              notify('Workspace connected.');
              done();
            }
          } catch {
            err();
          } finally {
            wait(false);
          }
        }}
      >
        <label>
          Organization key{' '}
          <input
            required
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <button className="btn black" disabled={busy}>
          Connect workspace
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              await disconnectOrg();
              set('');
              notify('Workspace disconnected.');
              done();
            } catch {
              err();
            }
          }}
        >
          Disconnect
        </button>
      </form>
    </details>
  );
}
function Nav() {
  return (
    <Link className="crumb" href="/dashboard">
      ← Dashboard
    </Link>
  );
}
export function Dashboard() {
  const [rows, set] = useState<RequestView[] | null>(null),
    [cursor, page] = useState<string | null>(null),
    [filter, select] = useState('all'),
    [q, search] = useState(''),
    [busy, wait] = useState(false),
    [locked, lock] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async (before?: string) => {
    const n = ++seq.current;
    wait(true);
    try {
      const r = await listRequests(before);
      if (n !== seq.current) return;
      lock(!r.ok && Boolean(r.locked));
      if (!r.ok) {
        if (!before) {
          set(null);
          page(null);
        }
        if (!r.locked) notify(r.error);
        return;
      }
      const data = r.data;
      set((prev) => (before ? [...(prev ?? []), ...data.items] : data.items));
      page(data.next_cursor);
    } catch {
      err();
    } finally {
      if (n === seq.current) wait(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);
  const visible = (rows ?? []).filter(
    (r) =>
      (filter === 'all' || filter === r.state) &&
      r.reference.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <main>
      <div className="band between">
        <div>
          <span className="chip">Organizer workspace</span>
          <h1>
            <Rise>Your dashboard.</Rise>
          </h1>
          <p className="intro">Track requests from invitation to evidence.</p>
          <Link className="underline" href="/evidence">
            Check Sepolia status ↗
          </Link>
        </div>
        <Link href="/dashboard/new" className="btn black">
          ＋ New request
        </Link>
      </div>
      <Connect open={locked} done={() => void load()} />
      <div className="stats">
        {[
          ['Loaded requests', rows?.length],
          [
            'Awaiting participant',
            rows?.filter((r) => r.state === 'participant_action_required').length,
          ],
          ['Completed runs', rows?.filter((r) => r.state === 'completed').length],
        ].map(([k, v]) => (
          <div className="stat" key={k}>
            {k}
            <b>{v ?? '—'}</b>
          </div>
        ))}
      </div>
      <section className="card">
        <div className="between">
          <h2>Requests</h2>
          <button className="btn small" disabled={busy} onClick={() => void load()}>
            ↻ Reload
          </button>
        </div>
        <div className="tools">
          <input
            className="search"
            aria-label="Search loaded requests"
            placeholder="Search loaded requests"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          <select
            aria-label="Filter requests by status"
            value={filter}
            onChange={(e) => select(e.target.value)}
          >
            <option value="all">All statuses</option>
            {requestStates.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
          <Info label="About request filters">
            Search and filters apply to loaded requests. Load the next page for older items.
          </Info>
        </div>
        {visible.map((r) => (
          <Link key={r.request_id} className="request" href={'/dashboard/requests/' + r.request_id}>
            <span className="avatar">↗</span>
            <div>
              <div className="reqname">{r.reference}</div>
              <span className="repo">Created {time(r.created_at)}</span>
            </div>
            <Badge s={r.state} />
          </Link>
        ))}
        {!visible.length && (
          <div className="empty">
            {busy
              ? 'Loading requests…'
              : locked
                ? 'Connect your workspace with its organization key to see your requests.'
                : rows === null
                  ? 'Your requests appear here.'
                  : rows.length
                    ? 'No requests match your filters.'
                    : 'No requests yet. Create your first request above.'}
          </div>
        )}
        {cursor && (
          <button className="btn" disabled={busy} onClick={() => void load(cursor)}>
            Load next page ↓
          </button>
        )}
      </section>
    </main>
  );
}
const options: CheckName[] = [
  'operator_consent',
  'github_access',
  'agent_wallet_control',
  'ens_binding',
  'ens_resolution',
  'account_policy',
  'runtime',
  'sample_task',
  'team_membership',
];
export function NewRequest() {
  const [teamMembership, setTeamMembership] = useState(false);
  const [mode, modeSet] = useState('provision');
  const [deadlineRange, setDeadlineRange] = useState({ min: '', max: '' });
  const [busy, wait] = useState(false),
    [created, set] = useState<{ id: string; path: string; expires: string } | null>(null);
  const retry = useRef({ input: '', key: '' });
  useEffect(() => {
    const now = Date.now();
    const localMinute = (value: number) => {
      const date = new Date(value);
      return new Date(value - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    };
    setDeadlineRange({ min: localMinute(now + 60_000), max: localMinute(now + 30 * 86400_000) });
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (String(f.get('pubkey') ?? '').includes('PRIVATE KEY')) {
      notify('Only enter a public key.');
      return;
    }
    const deadline = new Date(String(f.get('deadline')));
    if (
      !Number.isFinite(deadline.getTime()) ||
      deadline.getTime() <= Date.now() ||
      deadline.getTime() > Date.now() + 30 * 86400_000
    ) {
      notify('Choose a deadline within the next 30 days.');
      return;
    }
    const input = {
      reference: f.get('reference'),
      action: mode,
      ...(mode === 'connect_existing'
        ? {
            existing_agent: {
              id: f.get('agent'),
              mode: 'connected',
              endpoint: f.get('endpoint'),
              signing_key: f.get('pubkey'),
              wallets: [],
            },
          }
        : {}),
      resource_scope: { repo: f.get('repo'), permissions: ['contents:read'] },
      deadline: deadline.toISOString(),
      checks: [
        'operator_consent',
        ...(mode === 'connect_existing' ? ['agent_control'] : []),
        ...f.getAll('check'),
      ],
      ...(f.get('webhook') ? { webhook_url: f.get('webhook') } : {}),
      ...(teamMembership
        ? {
            roster: {
              members: String(f.get('roster') ?? '')
                .split(/[\s,]+/)
                .filter(Boolean),
            },
          }
        : {}),
    };
    const json = JSON.stringify(input);
    if (json !== retry.current.input) retry.current = { input: json, key: crypto.randomUUID() };
    wait(true);
    try {
      const r = await createRequest(input, retry.current.key);
      if (!r.ok) notify(r.error);
      else set(r.data);
    } catch {
      err();
    } finally {
      wait(false);
    }
  }
  return (
    <main className="work">
      <Nav />
      <div className="band">
        <span className="chip">Organizer · New request</span>
        <h1>
          <Rise>Set the scope.</Rise>
        </h1>
        <p className="intro">
          Choose what your research agent may read and what it needs to prove.
        </p>
      </div>
      <Connect done={() => {}} />
      {created ? (
        <section className="card">
          <h2>Your invitation is ready.</h2>
          <p>
            Share it privately before {time(created.expires)}. Keep a copy before leaving this page.
          </p>
          <input
            className="wide"
            readOnly
            aria-label="Private setup link"
            value={location.origin + created.path}
          />
          <div className="actions">
            <button
              className="btn black"
              onClick={() =>
                navigator.clipboard.writeText(location.origin + created.path).then(
                  () => notify('Invitation copied.'),
                  () => notify('Select the invitation and copy it manually.'),
                )
              }
            >
              Copy invitation
            </button>
            <Link className="btn" href={created.path}>
              Open setup ↗
            </Link>
            <Link className="btn" href={'/dashboard/requests/' + created.id}>
              View request
            </Link>
          </div>
        </section>
      ) : (
        <form onSubmit={submit}>
          <div className="grid">
            <section className="card">
              <h2>Request details</h2>
              <label className="field">
                Agent setup
                <select value={mode} onChange={(e) => modeSet(e.target.value)}>
                  <option value="provision">Create a research agent</option>
                  <option value="connect_existing">Connect an existing agent</option>
                </select>
              </label>
              {mode === 'connect_existing' && (
                <>
                  <label className="field">
                    Agent identifier
                    <input required type="text" name="agent" />
                  </label>
                  <label className="field">
                    Agent HTTPS endpoint
                    <input required type="url" name="endpoint" />
                  </label>
                  <label className="field">
                    Ed25519 public key
                    <textarea required name="pubkey" placeholder="Public PEM only" />
                  </label>
                </>
              )}
              <label className="field">
                Request name
                <input
                  required
                  maxLength={200}
                  name="reference"
                  type="text"
                  placeholder="Research team onboarding"
                />
              </label>
              <label className="field">
                GitHub repository
                <input
                  required
                  pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+"
                  name="repo"
                  type="text"
                  placeholder="organization/repository"
                />
              </label>
              <label className="field">
                Deadline{' '}
                <input
                  required
                  name="deadline"
                  type="datetime-local"
                  min={deadlineRange.min}
                  max={deadlineRange.max}
                />
              </label>
              <label className="field">
                Webhook URL <small>(optional)</small>
                <input name="webhook" type="url" placeholder="https://" />
              </label>
            </section>
            <section className="card lav">
              <h2>Requested checks</h2>
              <p>
                Repository contents are read-only.{' '}
                <Info label="About permissions">
                  Only the named repository is requested. The participant reviews the scope before
                  signing.
                </Info>
              </p>
              {options.map((k) => (
                <label className="tick" key={k}>
                  <input
                    type="checkbox"
                    name="check"
                    value={k}
                    defaultChecked={k !== 'team_membership'}
                    onChange={
                      k === 'team_membership'
                        ? (e) => setTeamMembership(e.target.checked)
                        : undefined
                    }
                    disabled={k === 'operator_consent'}
                  />
                  {label(k)}
                  {k === 'operator_consent' ? ' (required)' : ''}
                </label>
              ))}
              {teamMembership && (
                <label className="field">
                  Team roster
                  <textarea
                    name="roster"
                    required
                    placeholder="One operator wallet address per line"
                  />
                  <small>
                    1–500 unique addresses. The list stays private and cannot change after creation.
                    Membership uses the wallet that signs consent.
                  </small>
                </label>
              )}
            </section>
          </div>
          <button className="btn black" disabled={busy}>
            {busy ? 'Creating…' : 'Create setup invitation →'}
          </button>
        </form>
      )}
    </main>
  );
}
type RecordView = RequestView & { signed_result: SignedEnvelope | null };
export function RequestRecord({ id, report = false }: { id: string; report?: boolean }) {
  const [now, setNow] = useState(Date.now);
  const [record, set] = useState<RecordView | null>(null),
    [measured, measure] = useState<RuntimeMetrics | null>(null),
    [busy, wait] = useState(false),
    [locked, lock] = useState(false),
    [check, choose] = useState('');
  const seq = useRef(0),
    retry = useRef({ check: '', key: '' });
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [r, m] = await Promise.all([detail(id), report ? null : metrics(id)]);
      if (n !== seq.current) return;
      measure(m?.ok ? m.data : null);
      lock(!r.ok && Boolean(r.locked));
      if (r.ok) {
        set(r.data);
        choose((old) =>
          r.data.requested_checks.includes(old as CheckName)
            ? old
            : (r.data.requested_checks[0] ?? ''),
        );
      } else {
        set(null);
        if (!r.locked) notify(r.error);
      }
    } catch {
      err();
    }
  }, [id, report]);
  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);
  const root = '/dashboard/requests/' + id;
  useEffect(() => {
    if (!record) return;
    const update = () => setNow(Date.now());
    update();
    const deadlines = record.requested_checks
      .map((k) => Date.parse(record.checks[k].expires_at ?? ''))
      .filter((t) => t > Date.now());
    const timers = deadlines
      .filter((t) => t - Date.now() < 2147483647)
      .map((t) => setTimeout(update, t - Date.now() + 1));
    document.addEventListener('visibilitychange', update);
    return () => {
      timers.forEach(clearTimeout);
      document.removeEventListener('visibilitychange', update);
    };
  }, [record]);
  async function refresh(checks = check ? [check] : []) {
    if (!checks.length) {
      await load();
      return;
    }
    wait(true);
    const selection = [...checks].sort().join(',');
    if (retry.current.check !== selection)
      retry.current = { check: selection, key: crypto.randomUUID() };
    try {
      const r = await refreshChecks(id, checks, retry.current.key);
      if (!r.ok) notify(r.error);
      else {
        retry.current = { check: '', key: '' };
        notify('A new observation run was queued.');
        await load();
      }
    } catch {
      err();
    } finally {
      wait(false);
    }
  }
  async function download() {
    try {
      const r = await detail(id);
      if (!r.ok) {
        notify(r.error);
        return;
      }
      if (!r.data.signed_result) {
        notify('A signed result has not been issued for this request.');
        return;
      }
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(r.data.signed_result, null, 2)], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'onleash-' + id + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      err();
    }
  }
  return (
    <main className="work">
      <Nav />
      <section className="band">
        <span className="chip">{report ? 'Evidence report' : 'Request details'}</span>
        <h1>{record?.reference ?? (report ? 'Evidence report.' : 'Request details.')}</h1>
        {record && <Badge s={record.state} />}
        <div className="actions">
          <Link className="btn black" href={report ? root : root + '/report'}>
            {report ? 'View request' : 'Open evidence report'} ↗
          </Link>
          <button className="btn" onClick={() => void load()}>
            ↻ Reload
          </button>
        </div>
      </section>
      <Connect open={locked} done={() => void load()} />
      {locked ? (
        <section className="card">
          <h2>Connect your workspace</h2>
          <p>
            This request belongs to an organization. Enter its organization key above to see the
            {report
              ? ' check evidence and signed result.'
              : ' checks, refresh evidence and runtime metrics.'}
          </p>
        </section>
      ) : (
        <div className="grid">
          <section className="card">
            <h2>{report ? 'Check evidence' : 'Request overview'}</h2>
            {!report &&
              [
                ['Request ID', id],
                ['Organization ID', record?.organization_id ?? '—'],
                ['Created', record ? time(record.created_at) : '—'],
                ['Deadline', record ? time(record.deadline) : '—'],
                ['Agent', record?.agent?.ens ?? record?.agent?.id ?? '—'],
              ].map(([k, v]) => (
                <div className="kv" key={k}>
                  <span>{k}</span>
                  <span>{v}</span>
                </div>
              ))}
            {record?.requested_checks.map((k) => {
              const c = record.checks[k];
              const guidance = chainGuidance(k, c, now);
              return (
                <details key={k}>
                  <summary>
                    {label(k)} · {guidance?.title ?? label(c.result)}
                  </summary>
                  {guidance && (
                    <p>
                      {guidance.hint}{' '}
                      <Link href="/evidence" className="underline">
                        Sepolia status
                      </Link>
                    </p>
                  )}
                  <p>Observed {time(c.observed_at)}</p>
                  {c.expires_at && <p>Expires {time(c.expires_at)}</p>}
                  {c.method && <p>Method · {c.method}</p>}
                  {c.evidence?.map((v, n) => {
                    const href = evidenceLink(v.kind, v.ref);
                    return (
                      <p className="ref" key={n}>
                        {v.kind} ·{' '}
                        {href ? (
                          <a href={href} target="_blank" rel="noreferrer noopener">
                            {v.ref} ↗
                          </a>
                        ) : (
                          v.ref
                        )}
                      </p>
                    );
                  })}
                </details>
              );
            })}
          </section>
          <section className="card lav">
            <h2>{report ? 'Signed result' : 'Refresh check evidence'}</h2>
            {report ? (
              <>
                <p>Download the original signed envelope for independent verification.</p>
                <div className="actions">
                  <button className="btn black" onClick={() => void download()}>
                    Download result ↓
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      const url =
                        process.env.NEXT_PUBLIC_RECEIVER_URL ||
                        (location.hostname === '127.0.0.1' || location.hostname === 'localhost'
                          ? 'http://127.0.0.1:3001'
                          : '');
                      if (url) location.assign(url);
                      else notify('The receiving portal URL is not configured.');
                    }}
                  >
                    Open verifier ↗
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  Refresh all requested checks together before admission. The receiving portal
                  verifies fresh evidence and the onchain receipt independently.
                </p>
                <button
                  className="btn black"
                  disabled={busy || !record?.requested_checks.length}
                  onClick={() => void refresh(record?.requested_checks ?? [])}
                >
                  Refresh all requested checks
                </button>
                <label className="field">
                  Requested check
                  <select value={check} onChange={(e) => choose(e.target.value)}>
                    {!record && <option value="">Select check</option>}
                    {record?.requested_checks.map((k) => (
                      <option key={k} value={k}>
                        {label(k)}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn" disabled={busy || !check} onClick={() => void refresh()}>
                  Request refresh ↻
                </button>
                <Info label="About refresh">
                  Queues an observation run. It does not sign approvals, send chain transactions or
                  grant admission. The report updates when the run finishes; reload to see it.
                </Info>
              </>
            )}
          </section>
          {!report && <Metrics m={measured} />}
        </div>
      )}
      {id === chainEvidence.requestId && <Outcomes evidence={chainEvidence} />}
    </main>
  );
}
/** M4: what Leash measured for this request. Unknown values are labeled, never estimated. */
function Metrics({ m }: { m: RuntimeMetrics | null }) {
  const rows: [string, string][] = m
    ? [
        ['Participant setup', span(m.participant_ms)],
        [
          m.agent_mode === 'connected' ? 'Agent connection' : 'Agent provisioning',
          m.agent_mode ? span(m.setup_ms) : 'No agent yet',
        ],
        [
          'Health-check latency',
          m.health_check
            ? span(m.health_check.latency_ms) + ' · ' + label(m.health_check.result)
            : 'Not yet measured',
        ],
        ['Latest run', span(m.run_ms)],
        ['Research task', span(m.sample_task_ms)],
        ['Completed runs', String(m.runs_completed)],
        [
          'Cost',
          !m.cost
            ? 'No agent yet'
            : m.cost.amount_usd === null
              ? 'Unknown'
              : '$' + m.cost.amount_usd.toFixed(2),
        ],
      ]
    : [];
  return (
    <section className="card">
      <h2>Runtime metrics</h2>
      {!m ? (
        <p>Metrics are unavailable right now. Reload to try again.</p>
      ) : (
        <>
          {rows.map(([k, v]) => (
            <div className="kv" key={k}>
              <span>{k}</span>
              <span>{v}</span>
            </div>
          ))}
          {m.cost && <p className="muted">{m.cost.note}</p>}
          <Info label="About these numbers">
            onleash measures these from its own records. Participant setup runs from request
            creation to the participant finishing; provisioning from then until the agent was ready.
            Latest run includes time waiting in the queue.
          </Info>
        </>
      )}
    </section>
  );
}
