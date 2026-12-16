'use client';
import { useState, useEffect, type ReactNode } from 'react';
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
  cancelled: 'Cancelled before completion.',
  rejected: 'You rejected this request.',
  approved: 'Approved once. Waiting for execution.',
  running: 'The app is working on this request.',
  unknown: 'Outcome unknown. Check the provider before taking further action.',
  manual_review: 'Outcome unknown. A manual check is needed to avoid duplicate work.',
  failed: 'Execution failed. Review the activity before trying again.',
  verified: 'The result was verified.',
};

export function Review({
  request,
  now,
  busy,
  onDecision,
  children,
}: {
  request: Proposal;
  now: number;
  busy: boolean;
  onDecision: (choice: 'approve' | 'reject') => void;
  children?: ReactNode;
}) {
  const state = status(request, now);
  const seconds = Math.ceil((Date.parse(request.expires_at) - now) / 1000);
  const receipt = request.receipt;
  return (
    <article className="owner-review">
      <div className="owner-meta">
        <strong>
          {request.agent_name} · {request.organization_name}
        </strong>
        <span>
          {state === 'pending' && now
            ? 'Expires in ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
            : state.replaceAll('_', ' ')}
        </span>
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
      {request.body !== null && (
        <>
          <blockquote dir="auto">{request.body}</blockquote>
          <small>
            GitHub Markdown includes a hidden operation ID to prevent duplicate comments.
          </small>
        </>
      )}
      {state === 'pending' ? (
        <div className="owner-tools">
          <button
            disabled={
              busy || !now || request.action !== 'github:comment' || !request.body || !request.issue
            }
            className="solid"
            onClick={() => onDecision('approve')}
          >
            Approve once
          </button>
          <button disabled={busy || !now} onClick={() => onDecision('reject')}>
            Reject
          </button>
          {children}
        </div>
      ) : (
        <p role="status">{descriptions[state] ?? 'Status unavailable. Refresh for updates.'}</p>
      )}
      {state === 'verified' && receipt && /^https:\/\/github\.com\//i.test(receipt.url) && (
        <a href={receipt.url} target="_blank" rel="noreferrer">
          Open GitHub receipt #{receipt.id} ↗
        </a>
      )}
    </article>
  );
}
