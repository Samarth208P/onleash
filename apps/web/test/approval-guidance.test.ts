import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { sample } from '../src/features/agents/owner';
import { Review } from '../src/features/agents/review';
import { ReviewCase } from '../src/features/agents/action-reviews';
import { platformWrite } from '../src/app/platform/actions';

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'owner-session' }) }),
}));

const now = Date.now();
const request = sample(now);
function card(state: string, failed = false) {
  return renderToStaticMarkup(
    createElement(Review, {
      request: { ...request, state },
      now,
      busy: false,
      failed,
      onDecision: () => {},
    }),
  );
}

it('blocks both choices on an unconfirmed decision until a fresh read', () => {
  const html = card('pending', true);
  expect(html.match(/<button[^>]*disabled/g)).toHaveLength(2);
  expect(html).toContain('All outcomes');
});
it('distinguishes failed and unknown outcomes without offering an unsafe retry', () => {
  expect(card('expired')).toContain('new request');
  expect(card('failed')).toContain('Check access');
  expect(card('unknown')).toContain('Do not resubmit');
  expect(card('manual_review')).toContain('closed cases');
  for (const state of ['expired', 'failed', 'unknown', 'manual_review'])
    expect(card(state)).not.toContain('<button');
});
function observation(outcome: 'confirmed' | 'not_found' | 'inconclusive') {
  return renderToStaticMarkup(
    createElement(ReviewCase, {
      closed: outcome !== 'inconclusive',
      onSaved: () => {},
      item: {
        ...request,
        state: 'manual_review',
        marker: 'hidden',
        attempts: [],
        reviews: [
          { outcome, reviewer: 'owner', evidence: 'observed', created_at: request.expires_at },
        ],
      },
    }),
  );
}
it('distinguishes final observations from receipts and keeps inconclusive cases open', () => {
  for (const outcome of ['confirmed', 'not_found'] as const) {
    const html = observation(outcome);
    expect(html).toContain('owner observation');
    expect(html).not.toContain('Record review');
  }
  expect(observation('not_found')).toContain('new request');
  expect(observation('confirmed')).toContain('Do not repost');
  expect(observation('inconclusive')).toContain('Record review');
});
it('identifies a stale decision from the API conflict status', async ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: { message: 'Changed' } }, { status: 409 })),
  );
  expect(
    await platformWrite('/actions/323b111e-262a-4f5c-9a2f-3097d9e3368d/decision', 'owner', {
      decision: 'approve',
      digest: '0'.repeat(64),
    }),
  ).toMatchObject({ ok: false, conflict: true });
});

it('flags interrupted review saves so a fresh read is required', async ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network failure')));
  expect(
    await platformWrite('/owner/action-reviews/323b111e-262a-4f5c-9a2f-3097d9e3368d', 'owner', {
      outcome: 'inconclusive',
      evidence: 'No match',
    }),
  ).toMatchObject({ ok: false, unconfirmed: true });
});

it('shows the exact request origin, connection allowance and expiry', () => {
  for (const [initiator, label] of [
    ['paired_mcp', 'Paired assistant'],
    ['integration', 'Workspace integration'],
  ] as const) {
    const html = renderToStaticMarkup(
      createElement(Review, {
        request: {
          ...request,
          organization_id: '12345678-1234-4321-8123-123456789abc',
          initiator,
          max_calls: 7,
          used_calls: 3,
          body: 'Exact <text>\n  second line',
        },
        now,
        busy: false,
        failed: false,
        onDecision: () => {},
      }),
    );
    for (const value of [
      label,
      '12345678',
      '4 of 7 calls left',
      'acme/docs',
      '42',
      'Exact &lt;text&gt;\n  second line',
      request.expires_at,
    ])
      expect(html).toContain(value);
  }
});

it('renders non-color tone cues and explicit text for every decision and review state', () => {
  const expected: Record<string, { tone: string; label: string }> = {
    pending: { tone: 'wait', label: 'Expires in ' },
    approved: { tone: 'busy', label: 'approved' },
    running: { tone: 'busy', label: 'running' },
    verified: { tone: 'ok', label: 'verified' },
    expired: { tone: 'blocked', label: 'expired' },
    rejected: { tone: 'blocked', label: 'rejected' },
    cancelled: { tone: 'blocked', label: 'cancelled' },
    failed: { tone: 'blocked', label: 'failed' },
    unknown: { tone: 'blocked', label: 'unknown' },
    manual_review: { tone: 'blocked', label: 'manual review' },
  };
  for (const [state, { tone, label }] of Object.entries(expected)) {
    const html = card(state);
    expect(html, state).toContain(`data-tone="${tone}"`);
    expect(html, state).toContain(label);
  }
  const cases: {
    state: 'manual_review' | 'unknown';
    closed: boolean;
    tone: string;
    label: string;
  }[] = [
    { state: 'manual_review', closed: false, tone: 'wait', label: 'Needs review' },
    { state: 'unknown', closed: false, tone: 'busy', label: 'Awaiting read-back' },
    { state: 'manual_review', closed: true, tone: 'neutral', label: 'Reviewed' },
  ];
  for (const { state, closed, tone, label } of cases) {
    const html = renderToStaticMarkup(
      createElement(ReviewCase, {
        closed,
        onSaved: () => {},
        item: { ...request, state, marker: 'm', attempts: [], reviews: [] },
      }),
    );
    expect(html).toContain(`data-tone="${tone}"`);
    expect(html).toContain(label);
  }
});
