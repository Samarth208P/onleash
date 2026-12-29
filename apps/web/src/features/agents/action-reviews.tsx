'use client';
import { useEffect, useState } from 'react';
import { platformRead, platformWrite } from '../../app/platform/actions';
import { State } from './status';
import { Waiting } from './waiting';

const path = '/owner/action-reviews';
const outcomes = {
  inconclusive: 'Inconclusive · keep open',
  confirmed: 'Confirmed on GitHub · close',
  not_found: 'Confirmed absent · close',
};
type Case = {
  id: string;
  agent_name: string;
  organization_name: string;
  state: 'manual_review' | 'unknown';
  action: string;
  repo: string;
  issue: number | null;
  body: string | null;
  marker: string | null;
  attempts: { kind: string; ordinal: number; created_at: string }[];
  reviews: {
    reviewer: string;
    created_at: string;
    outcome: keyof typeof outcomes;
    evidence: string;
  }[];
};
type Page = { items: Case[]; next_cursor: string | null };

export function ReviewCase({
  item,
  closed,
  onSaved,
}: {
  item: Case;
  closed: boolean;
  onSaved: () => void;
}) {
  const resolution = item.reviews.find((review) => review.outcome !== 'inconclusive')?.outcome;
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <article className="owner-review" style={{ overflowWrap: 'anywhere' }}>
      <div className="owner-meta">
        <strong>
          {item.agent_name} · {item.organization_name}
        </strong>
        <State tone={closed ? 'neutral' : item.state === 'unknown' ? 'busy' : 'wait'}>
          {closed ? 'Reviewed' : item.state === 'unknown' ? 'Awaiting read-back' : 'Needs review'}
        </State>
      </div>
      <h3>
        {item.action === 'github:comment'
          ? 'Post comment'
          : item.issue
            ? 'Read issue'
            : 'Read repository'}{' '}
        ·{' '}
        <a
          href={'https://github.com/' + item.repo + (item.issue ? '/issues/' + item.issue : '')}
          target="_blank"
          rel="noreferrer"
        >
          {item.repo}
          {item.issue ? ' #' + item.issue : ''} ↗
        </a>
      </h3>
      <small>
        Request ID <code>{item.id}</code>
      </small>
      {closed && (
        <p role="status">
          This owner observation closed the review without retrying the action. It does not create a
          verified receipt.{' '}
          {resolution === 'confirmed'
            ? item.marker
              ? 'The owner found the comment. Do not repost.'
              : 'The owner confirmed the result.'
            : resolution === 'not_found'
              ? 'The owner found no match. If the work is still needed, check GitHub again before asking for a new request.'
              : 'Check the recorded evidence before acting.'}
        </p>
      )}
      {item.body && <blockquote dir="auto">{item.body}</blockquote>}
      {item.marker && <code>{item.marker}</code>}
      <h4>Execution attempts</h4>
      {!item.attempts.length && <p>No attempts recorded.</p>}
      <ol>
        {item.attempts.map((a) => (
          <li key={a.kind + a.ordinal}>
            {a.kind === 'dispatch' ? 'Dispatch' : 'Read-back'} {a.ordinal} ·{' '}
            {new Date(a.created_at).toLocaleString()}
          </li>
        ))}
      </ol>
      {item.reviews.length > 0 && (
        <details open={closed}>
          <summary>Owner observations ({item.reviews.length})</summary>
          {item.reviews.map((r, i) => (
            <p key={i}>
              <strong>{outcomes[r.outcome]}</strong> · {r.reviewer} ·{' '}
              {new Date(r.created_at).toLocaleString()}
              <br />
              {r.evidence}
            </p>
          ))}
        </details>
      )}
      {!closed &&
        (item.state === 'unknown' ? (
          <p>
            Wait for the worker to check GitHub. Refresh this list before taking further action. Do
            not resubmit.
          </p>
        ) : (
          <form
            className="platform-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || needsRefresh) return;
              const form = new FormData(e.currentTarget);
              setBusy(true);
              setError('');
              try {
                const r = await platformWrite(path + '/' + item.id, 'owner', {
                  outcome: form.get('outcome'),
                  evidence: form.get('evidence'),
                });
                if (!r.ok) {
                  setNeedsRefresh(!!(r.conflict || r.unconfirmed));
                  setError(
                    r.conflict
                      ? 'This case changed. Refresh reviews and check closed cases before recording another observation.'
                      : r.unconfirmed
                        ? 'Refresh reviews to check whether this observation was saved.'
                        : r.error,
                  );
                  return;
                }
                onSaved();
              } catch {
                setNeedsRefresh(true);
                setError('Refresh the list to check whether this observation was saved.');
              } finally {
                setBusy(false);
              }
            }}
          >
            <p>
              {item.marker
                ? 'Check the issue for the exact comment, hidden marker and GitHub App. If a match is ambiguous, keep this open. Do not repost.'
                : 'Check the provider activity for this request. Keep it open if you cannot verify the result.'}{' '}
              Saving records your observation and never retries the action.
            </p>
            <label>
              Outcome
              <select name="outcome" disabled={busy}>
                {Object.entries(outcomes).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Evidence
              <textarea
                name="evidence"
                required
                maxLength={1000}
                disabled={busy}
                placeholder="Record what you checked. Omit secrets and private content."
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="btn black" disabled={busy || needsRefresh}>
              {busy ? 'Saving…' : 'Record review'}
            </button>
          </form>
        ))}
    </article>
  );
}

export function ActionReviews({
  version = 0,
  onResolution,
}: { version?: number; onResolution?: () => void } = {}) {
  const [closed, setClosed] = useState(false);
  const [cursor, setCursor] = useState('');
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  function refresh(saved = false) {
    setPage(undefined);
    setCursor('');
    setRevision((x) => x + 1);
    setNotice(saved ? 'Observation saved. No action was retried.' : '');
  }
  useEffect(() => {
    let active = true;
    setError('');
    const query = new URLSearchParams();
    if (closed) query.set('closed', 'true');
    if (cursor) query.set('cursor', cursor);
    void platformRead(path + (query.toString() ? '?' + query : ''), 'owner')
      .then((reply) => {
        if (!active) return;
        if (reply.ok) setPage(reply.data as Page);
        else setError(reply.error);
      })
      .catch(() => {
        if (active) setError('Unable to load reviews. Refresh to try again.');
      });
    return () => {
      active = false;
    };
  }, [closed, cursor, revision, version]);
  return (
    <section className="platform-section">
      <h2>Execution reviews</h2>
      <div className="platform-actions">
        <button
          className="btn"
          onClick={() => {
            setClosed(!closed);
            refresh();
          }}
        >
          {closed ? 'Show open cases' : 'Show closed cases'}
        </button>
        <button className="btn" onClick={() => refresh()}>
          Refresh reviews
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error ? (
        <p role="alert">{error}</p>
      ) : !page ? (
        <Waiting label="Loading reviews…" />
      ) : !page.items.length ? (
        <p>{closed ? 'No closed cases.' : 'No open cases.'}</p>
      ) : (
        page.items.map((item) => (
          <ReviewCase
            key={item.id}
            item={item}
            closed={closed}
            onSaved={() => {
              refresh(true);
              onResolution?.();
            }}
          />
        ))
      )}
      {page?.next_cursor && (
        <button
          className="btn"
          onClick={() => {
            setCursor(page.next_cursor!);
            setPage(undefined);
          }}
        >
          Older cases
        </button>
      )}
    </section>
  );
}
