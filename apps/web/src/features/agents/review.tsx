'use client';
import { useState, useEffect, type ReactNode } from 'react';
import { State } from './status';
import { status, type Proposal } from './owner';

export function useClock() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const descriptions: Record<string, string> = {
  expired: 'Time ran out. Ask the app for a new request.',
  cancelled: 'Cancelled. Check the connection and permissions before requesting new work.',
  rejected: 'You rejected this request.',
  approved: 'Approved once. Waiting for execution.',
  running: 'The app is working on this request.',
  unknown:
    'GitHub may have received this request. Wait for the worker to check the result. Do not resubmit.',
  manual_review:
    'Automatic checks stopped. Match this request ID in Execution reviews under Approvals. Check open and closed cases before acting.',
  failed:
    'Execution failed. Check access and recent GitHub activity before asking for a new request.',
  verified: 'The result was verified.',
};

export function Review({
  request,
  now,
  busy,
  pending,
  failed,
  sample = false,
  onDecision,
  children,
}: {
  request: Proposal;
  now: number;
  busy: boolean;
  pending?: 'approve' | 'reject' | undefined;
  failed?: boolean;
  sample?: boolean;
  onDecision: (choice: 'approve' | 'reject') => void;
  children?: ReactNode;
}) {
  const state = status(request, now);
  const seconds = Math.ceil((Date.parse(request.expires_at) - now) / 1000);
  const receipt = request.receipt;
  const reason = failed
    ? 'Refresh to check the decision'
    : busy
      ? 'Wait for the current decision'
      : !now
        ? 'Checking expiry'
        : request.action !== 'github:comment' || !request.body || !request.issue
          ? 'Only complete comment requests can be approved'
          : '';
  const tone =
    state === 'pending'
      ? 'wait'
      : state === 'running' || state === 'approved'
        ? 'busy'
        : state === 'verified'
          ? 'ok'
          : 'blocked';
  return (
    <article className="owner-review">
      <div className="owner-meta">
        <strong>
          {request.agent_name} · {request.organization_name}
        </strong>
        <State tone={tone}>
          {state === 'pending' && now
            ? 'Expires in ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
            : state.replaceAll('_', ' ')}
        </State>
      </div>
      <h3>
        {request.action === 'github:comment'
          ? 'Post one comment'
          : request.action === 'github:repo'
            ? 'Read repository'
            : request.action === 'github:issue'
              ? 'Read issue'
              : request.action}
      </h3>
      <p>
        GitHub · {request.repo}
        {request.issue !== null ? ' #' + request.issue : ''}
      </p>
      {!sample && (
        <>
          <p>
            {request.initiator === 'paired_mcp'
              ? 'Paired assistant'
              : request.initiator === 'integration'
                ? 'Workspace integration'
                : 'Initiator unavailable'}
            {request.organization_id && (
              <>
                {' '}
                · Workspace <code>{request.organization_id.slice(0, 8)}</code>
              </>
            )}
          </p>
          {state === 'pending' && (
            <small>
              {request.max_calls !== undefined && request.used_calls !== undefined
                ? Math.max(0, request.max_calls - request.used_calls) +
                  ' of ' +
                  request.max_calls +
                  ' calls left on this connection. '
                : 'Connection limit unavailable. '}
              Expires{' '}
              <time dateTime={request.expires_at}>
                {new Date(request.expires_at).toUTCString()}
              </time>
              .
            </small>
          )}
        </>
      )}
      {request.body !== null && (
        <>
          <blockquote dir="auto">{request.body}</blockquote>
          {state === 'pending' && (
            <small>
              {sample
                ? 'Sample only · Nothing will be published.'
                : 'Approval allows one GitHub post with a hidden duplicate-prevention ID. Revoking access later leaves the comment in place. To change the text, reject this request and ask the proposer to submit a new draft for approval.'}
            </small>
          )}
        </>
      )}
      {state === 'pending' ? (
        <div className="owner-tools">
          {failed && (
            <span role="alert">
              Check All outcomes for the latest decision before acting again.
            </span>
          )}
          <button
            title={reason || undefined}
            disabled={!!reason}
            className="solid"
            onClick={() => onDecision('approve')}
          >
            {pending === 'approve' ? <State tone="busy">Approving…</State> : 'Approve once'}
          </button>
          <button
            title={failed || busy || !now ? reason : undefined}
            disabled={failed || busy || !now}
            onClick={() => onDecision('reject')}
          >
            {pending === 'reject' ? <State tone="busy">Rejecting…</State> : 'Reject'}
          </button>
          {children}
        </div>
      ) : (
        <p role="status">{descriptions[state] ?? 'Status unavailable. Refresh for updates.'}</p>
      )}
      {(state === 'manual_review' || state === 'unknown') && (
        <small>
          Request ID <code>{request.id}</code>
        </small>
      )}
      {state === 'verified' && receipt && /^https:\/\/github\.com\//i.test(receipt.url) && (
        <a href={receipt.url} target="_blank" rel="noreferrer">
          Open GitHub receipt #{receipt.id} ↗
        </a>
      )}
    </article>
  );
}
