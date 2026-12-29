'use client';
import { download } from '../../lib/download';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { PlatformAgent, PlatformConnection } from '@leash/shared';
import { platformRead, platformWrite } from '../../app/platform/actions';
import {
  status,
  metricsPath,
  exportActivity,
  exportPeriod,
  exportRequest,
  ExportRateLimit,
  exportLimit,
  type Proposal,
} from './owner';
import { Effect, State } from './status';
import { Rotation } from './controls';
import { Review, useClock } from './review';
import { Waiting } from './waiting';
import './owner.css';

async function read<T>(path: string) {
  const reply = await platformRead(path, 'owner');
  if (!reply.ok && reply.rateLimited) throw new ExportRateLimit(reply.error);
  if (!reply.ok) throw Error(reply.error);
  return reply.data as T;
}
function message(reason: unknown) {
  return reason instanceof Error
    ? reason.message
    : 'Connection interrupted. Refresh to check the result.';
}

type InboxPage = { items: Proposal[]; next_cursor: string | null; pending_count: number };
const unfinished = (item: Proposal) => ['approved', 'running', 'unknown'].includes(item.state);
export function Inbox({
  version = 0,
  outcomes = false,
  onDecision,
}: {
  /** Changes when the workspace refreshes. Requests stay on screen while they reload. */
  version?: number;
  outcomes?: boolean;
  onDecision?: () => void;
}) {
  const [revision, reload] = useState(0);
  const [items, setItems] = useState<Proposal[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [deciding, setDeciding] = useState<{ id: string; choice: 'approve' | 'reject' }>();
  const [failure, setFailure] = useState('');
  const [history, setHistory] = useState(outcomes);
  const [next, setNext] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [stale, setStale] = useState(false);
  const [loaded, setLoaded] = useState('');
  const path = history ? '/actions?history=all' : '/actions?status=pending';
  const now = useClock();
  function accept(page: InboxPage, append = false) {
    setNext(page.next_cursor);
    setTotal(page.pending_count);
    setItems((previous) => (append ? [...previous, ...page.items] : page.items));
  }
  async function loadMore() {
    if (!next || busy) return;
    setBusy(true);
    try {
      accept(await read<InboxPage>(path + '&cursor=' + next), true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let active = true;
    setBusy(true);
    setStale(false);
    setError('');
    read<InboxPage>(path)
      .then((result) => {
        if (!active) return;
        accept(result);
        setLoaded(path);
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
  }, [revision, version, path]);
  // Only follow unfinished writes already on screen. Never reorder a review under the pointer.
  const tracked =
    history && !busy && !error
      ? items
          .filter(unfinished)
          .map((item) => item.id)
          .join(',')
      : '';
  useEffect(() => {
    if (!tracked) return;
    const ids = tracked.split(',');
    let active = true;
    let remaining = Math.max(12, Math.ceil(ids.length / 20));
    let offset = 0;
    let timer = window.setTimeout(check, 5000);
    async function check() {
      if (!active) return;
      if (!document.hidden) {
        try {
          const batch = ids.slice(offset, offset + 20);
          offset = offset + 20 >= ids.length ? 0 : offset + 20;
          const result = await read<{ items: Proposal[] }>('/actions?ids=' + batch.join(','));
          if (!active) return;
          const updates = new Map(result.items.map((item) => [item.id, item]));
          setItems((previous) =>
            previous.map((item) => (unfinished(item) ? (updates.get(item.id) ?? item) : item)),
          );
          remaining--;
          if (!remaining || updates.size !== batch.length) setStale(true);
        } catch (e) {
          if (active) setError(message(e) + ' Refresh the inbox to check the result.');
          return;
        }
      }
      if (active && remaining > 0) timer = window.setTimeout(check, 5000);
    }
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [tracked, revision]);
  const pending = items.filter((item) => status(item, now) === 'pending');
  const visible = history ? items : pending;
  async function submit(request: Proposal, decision: 'approve' | 'reject') {
    if (busy) return;
    setDeciding({ id: request.id, choice: decision });
    setFailure('');
    setBusy(true);
    setError('');
    try {
      const result = await platformWrite('/actions/' + request.id + '/decision', 'owner', {
        decision,
        digest: request.digest,
      });
      if (!result.ok) {
        setFailure(request.id);
        setError(
          result.conflict
            ? 'This request changed, expired or was already decided. Refresh the inbox to see its latest state.'
            : result.unconfirmed
              ? 'Decision unconfirmed. Refresh the inbox before taking further action.'
              : result.error,
        );
        return;
      }
      setItems((previous) =>
        previous.map((item) => (item.id === request.id ? (result.data as Proposal) : item)),
      );
      setHistory(true);
    } catch {
      setFailure(request.id);
      setError('Decision unconfirmed. Refresh the inbox before taking further action.');
    } finally {
      onDecision?.();
      setDeciding(undefined);
      setBusy(false);
    }
  }
  return (
    <>
      <section className="owner-area desk-inbox">
        <div className="owner-meta">
          <h2>
            {outcomes ? 'Requests and receipts' : 'Approvals'}
            {!history && loaded && (
              <span className="desk-count">
                {loaded === path ? Math.max(0, total - items.length + pending.length) : total}
              </span>
            )}
          </h2>
          <div className="owner-tools">
            <button disabled={busy} aria-pressed={!history} onClick={() => setHistory(false)}>
              Pending
            </button>
            <button disabled={busy} aria-pressed={history} onClick={() => setHistory(true)}>
              All outcomes
            </button>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <div key={String(history)} className="desk-panel-view">
          {busy && loaded === path && (
            <p role="status" className="sr-only">
              Updating requests…
            </p>
          )}
          {busy && loaded !== path && !visible.length ? (
            <Waiting label="Updating requests…" />
          ) : (
            !visible.length &&
            !error && (
              <div className="desk-clear">
                <img alt="" src="/art/shield.webp" width="84" height="88" />
                <h3>{history ? 'No requests yet.' : 'All caught up'}</h3>
                <p>
                  {history
                    ? 'Your requests and verified receipts will appear here.'
                    : 'No requests waiting for review.'}
                </p>
                {!history && (
                  <a href="/demo" className="desk-inline">
                    Practice a review ↗
                  </a>
                )}
              </div>
            )
          )}
          {!history && visible.length > 1 && <p className="platform-muted">Soonest expiry first</p>}
          {visible.map((request) => (
            <Review
              key={request.id}
              request={request}
              now={now}
              busy={busy || !!error}
              pending={deciding?.id === request.id ? deciding.choice : undefined}
              failed={failure === request.id && !!error}
              onDecision={(choice) => void submit(request, choice)}
            />
          ))}
          {next && (
            <button disabled={busy || !!error} onClick={() => void loadMore()}>
              Load more requests
            </button>
          )}
          {stale && tracked && (
            <p role="status">
              Some outcomes may have changed. Refresh the inbox for the latest status.
            </p>
          )}
        </div>
        <button
          className="desk-refresh"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError('');
            reload((n) => n + 1);
          }}
        >
          {busy ? 'Refreshing…' : 'Refresh inbox'}
        </button>
      </section>
    </>
  );
}

type Profile = {
  next_cursor: string | null;
  fingerprint: string;
  keys: { id: string; valid_from: string; retired_at: string | null; public_key: string }[];
};
const countSchema = z.number().int().nonnegative();
const metricsSchema = z
  .object({
    from: z.string().datetime(),
    to: z.string().datetime(),
    evaluations: z
      .array(
        z.object({
          task: z.string(),
          evaluator: z.string(),
          runtime: z.string(),
          passed: countSchema,
          failed: countSchema,
        }),
      )
      .default([]),
    verified_research: countSchema,
    verified_github: countSchema,
    success_evidence: z
      .object({
        policy_matched: countSchema,
        policy_unknown: countSchema,
        proof_present: countSchema,
        proof_unknown: countSchema,
      })
      .optional(),
    unresolved: countSchema,
    allowed: countSchema,
    denied: countSchema,
    succeeded: countSchema,
    failed: countSchema,
    cancelled: countSchema,
    active_connections: countSchema,
    success_rate: z.number().min(0).max(1).nullable(),
    p50_ms: z.number().nullable(),
    p95_ms: z.number().nullable(),
    timed_count: countSchema,
    approval_count: countSchema.optional(),
    approval_p50_ms: z.number().nonnegative().nullable().optional(),
    approval_p95_ms: z.number().nonnegative().nullable().optional(),
    failure_counts: z
      .object({
        github: countSchema,
        mismatch: countSchema,
        unavailable: countSchema,
        research: countSchema,
      })
      .optional(),
    undated_jobs: countSchema,
  })
  .refine((v) => Date.parse(v.from) < Date.parse(v.to));
const decision = z.object({
  id: z.string().uuid(),
  action: z.string().max(256),
  created_at: z.string().datetime(),
  allowed: z.boolean(),
});
const exportSchema = z.object({
  items: z.array(decision.strict()).max(500),
  next_cursor: z.string().uuid().nullable(),
});
const pageSchema = exportSchema.extend({
  items: z.array(decision.extend({ reason: z.string() })).max(50),
});
type Metrics = z.infer<typeof metricsSchema>;
type Page = z.infer<typeof pageSchema>;
async function validated<T>(path: string, schema: z.ZodType<T>) {
  const result = schema.safeParse(await read<unknown>(path));
  if (!result.success) throw Error('Invalid response. Refresh and try again.');
  return result.data;
}

const partSchema = z.object({
  parts: z.array(
    z.object({ allowed: countSchema, denied: countSchema, last_id: z.string().uuid() }),
  ),
});
function PeriodDownload({ root, metrics }: { root: string; metrics: Metrics }) {
  const total = metrics.allowed + metrics.denied;
  const [plan, setPlan] = useState<z.infer<typeof partSchema>>();
  const [problem, setProblem] = useState('');
  const [selected, select] = useState(0);
  const [retry, reload] = useState(0);
  useEffect(() => {
    if (total <= exportLimit) return;
    let active = true;
    setProblem('');
    validated(root + '/export-parts?from=' + metrics.from + '&to=' + metrics.to, partSchema)
      .then((value) => {
        if (!active) return;
        const { parts } = value;
        if (
          parts.length !== Math.ceil(total / exportLimit) ||
          parts.some(
            (p, i) => p.allowed + p.denied !== Math.min(exportLimit, total - i * exportLimit),
          ) ||
          parts.reduce((n, p) => n + p.allowed, 0) !== metrics.allowed
        )
          throw Error('History changed. Refresh results.');
        setPlan(value);
      })
      .catch((e) => {
        if (active) setProblem(message(e));
      });
    return () => {
      active = false;
    };
  }, [total, metrics, root, retry]);
  if (total <= exportLimit) return <FileDownload root={root} metrics={metrics} />;
  if (problem)
    return (
      <p role="alert">
        {problem} <button onClick={() => reload((n) => n + 1)}>Retry file list</button>
      </p>
    );
  if (!plan) return <p role="status">Preparing file list…</p>;
  const part = plan.parts[selected]!;
  return (
    <>
      <p>
        {total} decisions in {plan.parts.length} files, newest first. Download each file separately.
      </p>
      <label>
        File{' '}
        <select value={selected} onChange={(e) => select(Number(e.target.value))}>
          {plan.parts.map((p, i) => (
            <option key={p.last_id} value={i}>
              {i + 1} of {plan.parts.length} · {p.allowed + p.denied} decisions
            </option>
          ))}
        </select>
      </label>
      <FileDownload
        key={part.last_id}
        root={root}
        metrics={metrics}
        part={part}
        index={selected}
        after={plan.parts[selected - 1]?.last_id ?? null}
      />
    </>
  );
}

function FileDownload({
  root,
  metrics,
  part,
  index = 0,
  after = null,
}: {
  root: string;
  metrics: Metrics;
  part?: { last_id: string; allowed: number; denied: number };
  index?: number;
  after?: string | null;
}) {
  const [waiting, setWaiting] = useState(false);
  const [format, setFormat] = useState<'csv' | 'json'>();
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const total = part ? part.allowed + part.denied : metrics.allowed + metrics.denied;
  useEffect(() => {
    if (!format) return;
    const controller = new AbortController();
    setWaiting(false);
    let active = true;
    setError('');
    setCount(0);
    exportPeriod(
      root,
      part ? { ...metrics, ...part } : metrics,
      format,
      async (path) => {
        const page = await exportRequest(
          () => validated(path, exportSchema),
          controller.signal,
          setWaiting,
        );
        if (!active) throw Error('Cancelled');
        return page;
      },
      setCount,
      part ? { after, last: part.last_id } : undefined,
    )
      .then((parts) => {
        if (active)
          download(
            parts,
            format,
            (
              'authorization-' +
              metrics.from +
              '-until-' +
              metrics.to +
              (part ? '-part-' + (index + 1) : '')
            ).replaceAll(':', '-'),
          );
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setFormat(undefined);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [format, metrics, root, part, after, index]);
  if (!total) return null;
  return (
    <>
      <p>
        {part
          ? 'Export file ' + (index + 1) + ' with ' + total + ' decisions.'
          : 'Export all ' + total + ' decisions in this period.'}{' '}
        Files omit resource names, reasons and connection IDs.
      </p>
      <div className="owner-tools">
        {format ? (
          <>
            <span role="status">
              {waiting ? (
                'Export limit reached. Resuming in about a minute.'
              ) : (
                <>
                  Preparing {count} of {total} decisions…
                </>
              )}
            </span>
            <button onClick={() => setFormat(undefined)}>
              {waiting ? 'Cancel export' : 'Stop after this page'}
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setFormat('csv')}>Export period as CSV</button>
            <button onClick={() => setFormat('json')}>Export period as JSON</button>
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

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
  const [retryResults, refreshResults] = useState(0);
  const [retryHistory, refreshHistory] = useState(0);
  const [keyError, setKeyError] = useState('');
  const [retryKeys, refreshKeys] = useState(0);
  useEffect(() => {
    let active = true;
    setKeyError('');
    read<Profile>(root)
      .then((value) => {
        if (active) setProfile(value);
      })
      .catch((e) => {
        if (active) setKeyError(message(e));
      });
    return () => {
      active = false;
    };
  }, [root, retryKeys]);
  useEffect(() => {
    let active = true;
    setError('');
    validated(root + '/activity', pageSchema)
      .then((value) => {
        if (active) setPage(value);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [root, retryHistory]);
  useEffect(() => {
    let active = true;
    setMetrics(null);
    setWindowError('');
    validated(path, metricsSchema)
      .then((value) => {
        if (active) setMetrics(value);
      })
      .catch((e) => {
        if (active) setWindowError(message(e));
      });
    return () => {
      active = false;
    };
  }, [path, retryResults]);
  async function more() {
    if (!page?.next_cursor) return;
    setLoading(true);
    setError('');
    try {
      const result = await validated(root + '/activity?cursor=' + page.next_cursor, pageSchema);
      setPage({ ...result, items: [...page.items, ...result.items] });
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }
  async function moreKeys() {
    if (!profile?.next_cursor) return;
    setLoading(true);
    try {
      const next = await read<Profile>(root + '?cursor=' + profile.next_cursor);
      if (next.fingerprint !== profile.fingerprint) throw Error('Key changed. Reload the profile.');
      setProfile({ ...next, keys: [...profile.keys, ...next.keys] });
    } catch (e) {
      setKeyError(message(e));
    } finally {
      setLoading(false);
    }
  }
  function save(format: 'json' | 'csv') {
    if (page) download([exportActivity(page.items, format)], format, 'authorization-history');
  }
  return (
    <div className="owner-record">
      {keyError && (
        <p role="alert">
          {keyError} <button onClick={() => refreshKeys((n) => n + 1)}>Retry key history</button>
        </p>
      )}
      {profile && (
        <>
          <details>
            <summary>
              Signing key history ({profile.keys.length}
              {profile.next_cursor ? '+' : ''})
            </summary>
            <p>SHA-256</p>
            <code>{profile.fingerprint}</code>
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
            {profile.next_cursor && (
              <button disabled={loading} onClick={() => void moreKeys()}>
                Load older keys
              </button>
            )}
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
            aria-pressed={path.endsWith('days=' + days)}
            onClick={() => {
              setCustom(false);
              refreshResults((n) => n + 1);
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
              refreshResults((n) => n + 1);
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
        <p role="alert">
          {windowError} <button onClick={() => refreshResults((n) => n + 1)}>Retry results</button>
        </p>
      ) : !metrics ? (
        <p role="status">Loading metrics…</p>
      ) : (
        <>
          <small>
            {metrics.from} until {metrics.to} · UTC, end excluded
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
            {metrics.verified_research} verified research results · {metrics.verified_github} GitHub
            receipts recorded in this period · {metrics.unresolved} currently unresolved
          </p>
          <p>
            <strong>Evidence for successful executions</strong>
          </p>
          {metrics.success_evidence ? (
            <>
              <p>
                Policy records · {metrics.success_evidence.policy_matched} matched ·{' '}
                {metrics.success_evidence.policy_unknown} unknown
              </p>
              <p>
                Provider evidence · {metrics.success_evidence.proof_present} recorded ·{' '}
                {metrics.success_evidence.proof_unknown} unknown
              </p>
            </>
          ) : (
            <p>Policy and provider evidence unavailable.</p>
          )}
          <p className="platform-muted">
            A policy match requires a scoped research grant or recorded approval before GitHub
            dispatch. Provider evidence requires a repository readback or GitHub receipt. Missing
            evidence stays unknown.
          </p>
          <p>
            Timed executions: {metrics.timed_count} · Median{' '}
            {metrics.p50_ms == null ? 'unavailable' : metrics.p50_ms + ' ms'} · p95{' '}
            {metrics.p95_ms == null ? 'unavailable' : metrics.p95_ms + ' ms'} · Cost unknown
          </p>
          {metrics.approval_count !== undefined && (
            <p>
              Owner approval wait · {metrics.approval_count} approved comments · Median{' '}
              {metrics.approval_p50_ms == null
                ? 'unavailable'
                : Math.round(metrics.approval_p50_ms) + ' ms'}{' '}
              · p95{' '}
              {metrics.approval_p95_ms == null
                ? 'unavailable'
                : Math.round(metrics.approval_p95_ms) + ' ms'}
            </p>
          )}
          {metrics.failure_counts && metrics.failed > 0 && (
            <p>
              Failed executions · {metrics.failure_counts.github} GitHub actions ·{' '}
              {metrics.failure_counts.mismatch} summary mismatches ·{' '}
              {metrics.failure_counts.unavailable} research unavailable ·{' '}
              {metrics.failure_counts.research} other research failures
            </p>
          )}
          <small>
            Source · onleash authorization decisions, actions and research jobs. Permission alone
            does not prove completion.
          </small>
          {metrics.undated_jobs > 0 && (
            <p>
              {metrics.undated_jobs} older jobs have no completion date and are excluded from period
              totals.
            </p>
          )}
          <details>
            <summary>Repository summary accuracy</summary>
            <p>
              Each check compares a signed summary with an independent read of the same commit. Only
              completed, versioned comparisons count. Older jobs, cancellations and unavailable
              checks are excluded.
            </p>
            {metrics.evaluations.length === 0 && <p>No versioned comparisons in this period.</p>}
            {metrics.evaluations.map(({ task, evaluator, runtime, passed, failed }) => (
              <p key={JSON.stringify([task, evaluator, runtime])}>
                <strong>
                  {passed} of {passed + failed} matched
                </strong>{' '}
                · {failed} mismatched
                <br />
                Task {task} · Evaluator {evaluator} · Reported runtime {runtime}
              </p>
            ))}
          </details>
          <PeriodDownload root={root} metrics={metrics} />
        </>
      )}
      <h3>Authorization history · All dates · UTC</h3>
      {error && (
        <p role="alert">
          {error}{' '}
          <button onClick={() => (page ? void more() : refreshHistory((n) => n + 1))}>
            Retry history
          </button>
        </p>
      )}
      {page &&
        (!page.items.length ? (
          <p>No decisions recorded.</p>
        ) : (
          <>
            {page.items.map((item) => (
              <p key={item.id}>
                {new Date(item.created_at).toISOString()} · {item.allowed ? 'Allowed' : 'Denied'} ·{' '}
                {item.action} · {item.reason}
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
              <button disabled={loading} onClick={() => save('csv')}>
                Download CSV
              </button>
              <button disabled={loading} onClick={() => save('json')}>
                Download JSON
              </button>
            </div>
          </>
        ))}
    </div>
  );
}

type AuditEntry = {
  cursor: string;
  event: string;
  occurred_at: string;
  connection_id: string | null;
};
type AuditPage = { items: AuditEntry[]; next_cursor: string | null };
function Lifecycle({ agent, refresh }: { agent: PlatformAgent; refresh: () => Promise<void> }) {
  const root = '/agents/' + agent.id;
  const [audit, setAudit] = useState<AuditPage>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [confirm, setConfirm] = useState(false);
  async function history(cursor?: string) {
    setProblem('');
    setBusy(true);
    try {
      const page = await read<AuditPage>(root + '/audit' + (cursor ? '?before=' + cursor : ''));
      setAudit((old) => (cursor && old ? { ...page, items: [...old.items, ...page.items] } : page));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function rotate() {
    setProblem('');
    setBusy(true);
    setNotice('');
    try {
      const current = await read<Profile>(root);
      if (!current.keys.some((k) => !k.retired_at && k.public_key === agent.public_key))
        throw Error('The key changed. Refresh before continuing.');
      const reply = await platformWrite(root + '/keys/managed', 'owner', {
        fingerprint: current.fingerprint,
      });
      if (!reply.ok) throw Error(reply.error);
      setConfirm(false);
      setNotice('Key rotated. Reconnect apps to restore access.');
      await refresh();
      await history();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="desk-life">
      {agent.managed && !agent.disabled_at && (
        <details>
          <summary>Rotate signing key</summary>
          <small>Requires sign-in within five minutes.</small>
          {confirm && (
            <Effect target={agent.name}>
              Changes endpoint, revokes all connections and cancels pending requests.
            </Effect>
          )}
          <div className="owner-tools">
            {confirm ? (
              <>
                <button className="scope-final" disabled={busy} onClick={() => void rotate()}>
                  {busy ? 'Rotating…' : 'Rotate key'}
                </button>
                <button disabled={busy} onClick={() => setConfirm(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button disabled={busy} onClick={() => setConfirm(true)}>
                Review key change
              </button>
            )}
          </div>
        </details>
      )}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open && !audit && !busy) void history();
        }}
      >
        <summary>Access history</summary>
        {audit?.items.map((item) => (
          <div className="desk-event" key={item.cursor}>
            <strong>{item.event.replaceAll('_', ' ')}</strong>
            <time dateTime={item.occurred_at}>{new Date(item.occurred_at).toLocaleString()}</time>
            {item.connection_id && <small>Connection {item.connection_id.slice(0, 8)}</small>}
          </div>
        ))}
        {audit && !audit.items.length && <p>No recorded changes yet.</p>}
        {audit?.next_cursor && (
          <button disabled={busy} onClick={() => void history(audit.next_cursor!)}>
            Older changes
          </button>
        )}
        {busy && <p role="status">Updating…</p>}
      </details>
      {problem && <p role="alert">{problem}</p>}
      {notice && (
        <p role="status">
          <State tone="ok">{notice}</State>
        </p>
      )}
    </div>
  );
}
export function AgentProfile({
  agent,
  connections,
  refresh,
}: {
  agent: PlatformAgent & {
    paused_at?: string | null;
    key_control?: 'managed_runtime' | 'external_key_proof';
    paired_assistant?: boolean;
  };
  connections: PlatformConnection[];
  refresh: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  type Action = 'pause' | 'resume' | 'disable';
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState('');
  const [failed, setFailed] = useState<Action>();
  const [undo, setUndo] = useState<'resume' | 'pause'>();
  const [confirm, setConfirm] = useState(false);
  const command = agent.paused_at ? 'resume' : 'pause';
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(undefined), 8000);
    return () => clearTimeout(timer);
  }, [undo]);
  async function control(action: Action) {
    if (busy) return;
    setBusy(action);
    setError('');
    setFailed(undefined);
    setUndo(undefined);
    try {
      const result = await platformWrite('/agents/' + agent.id + '/' + action, 'owner');
      if (!result.ok) throw Error(result.error);
      await refresh();
      setConfirm(false);
      if (action !== 'disable') setUndo(action === 'pause' ? 'resume' : 'pause');
    } catch (e) {
      setFailed(action);
      setError(message(e));
    } finally {
      setBusy(undefined);
    }
  }
  const own = connections.filter((c) => c.agent_id === agent.id);
  const count = own.filter((c) => c.active).length;
  return (
    <>
      <div className="scope-tools">
        <h3>{agent.name}</h3>
        {busy ? (
          <State tone="busy">
            {{ pause: 'Pausing…', resume: 'Resuming…', disable: 'Disabling…' }[busy]}
          </State>
        ) : (
          <State tone={agent.disabled_at || agent.paused_at ? 'blocked' : count ? 'ok' : 'neutral'}>
            {agent.disabled_at
              ? 'Disabled'
              : agent.paused_at
                ? 'Paused'
                : count
                  ? 'Active'
                  : 'Unconnected'}
          </State>
        )}
      </div>
      <p>
        {agent.managed
          ? 'Managed agent'
          : agent.key_control === 'external_key_proof'
            ? 'External agent · Key proof verified'
            : 'External agent'}{' '}
        · {count} active {count === 1 ? 'connection' : 'connections'}
      </p>
      {agent.paired_assistant && <p>Paired assistant · Scoped MCP credential</p>}
      <div className="owner-area">
        <div className="owner-tools">
          <button
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
              setConfirm(false);
            }}
          >
            {open ? 'Close profile' : 'View profile'}
          </button>
          {!agent.disabled_at && (
            <details className="scope-controls">
              <summary aria-label={'Actions for ' + agent.name}>•••</summary>
              <button disabled={!!busy} onClick={() => void control(command)}>
                {busy === command
                  ? command === 'pause'
                    ? 'Pausing…'
                    : 'Resuming…'
                  : command === 'pause'
                    ? 'Pause agent'
                    : 'Resume agent'}
              </button>
              <button disabled={!!busy} className="scope-warning" onClick={() => setConfirm(true)}>
                Disable agent
              </button>
            </details>
          )}
        </div>
        {!agent.disabled_at && undo === command && (
          <div className="scope-feedback" role="status">
            <State tone="ok">✓ {command === 'resume' ? 'Agent paused.' : 'Agent resumed.'}</State>
            <button onClick={() => void control(command)}>Undo</button>
          </div>
        )}
        {confirm && !agent.disabled_at && (
          <div className="scope-confirm">
            <Effect target={agent.name}>
              Permanently disables this agent, its key and all connections.
            </Effect>
            <div className="owner-tools">
              <button disabled={!!busy} onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                disabled={!!busy}
                className="scope-final"
                onClick={() => void control('disable')}
              >
                {busy === 'disable' ? 'Disabling…' : 'Confirm disable'}
              </button>
            </div>
          </div>
        )}
        {error && (
          <div role="alert">
            {error}{' '}
            {failed && (failed === command || (failed === 'disable' && confirm)) && (
              <button onClick={() => void control(failed)}>Retry</button>
            )}
          </div>
        )}
        {open && (
          <>
            <details>
              <summary>Identity details</summary>
              <p>{agent.description}</p>
              <p>{agent.endpoint}</p>
              <p>
                {agent.managed
                  ? 'Signing key held by onleash'
                  : 'The endpoint is self-reported. A signature proves control of the key only.'}
              </p>
              {agent.paired_assistant && (
                <p>
                  Pairing authorizes a client through a connection. Its identity and signing key are
                  unverified.
                </p>
              )}
              <code>{agent.id}</code>
            </details>
            {!agent.managed && !agent.disabled_at && (
              <Rotation id={agent.id} name={agent.name} refresh={refresh} />
            )}
            <Lifecycle agent={agent} refresh={refresh} />
            <Evidence key={agent.public_key + agent.paused_at} id={agent.id} connections={own} />
          </>
        )}
      </div>
    </>
  );
}
