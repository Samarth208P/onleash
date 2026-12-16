'use client';
import { useState, useEffect } from 'react';
import { sample, status, decide } from '../../features/agents/owner';
import { Review, useClock } from '../../features/agents/review';
import '../../features/agents/owner.css';

import { DeskBar, useAppearance } from '../../features/agents/desk';
export default function Demo() {
  const now = useClock();
  const [request, setRequest] = useState(() => sample(0));
  const [editing, setEditing] = useState(false);
  const [show, setShow] = useState(false);
  const theme = useAppearance();
  useEffect(() => {
    setRequest(sample(Date.now()));
  }, []);
  const state = status(request, now);
  function restart() {
    setRequest(sample(Date.now()));
    setShow(false);
    setEditing(false);
  }
  return (
    <>
      <DeskBar {...theme}>
        <a href="/platform">Open platform ↗</a>
      </DeskBar>
      <main className="owner-area owner-demo" data-dark={theme.dark}>
        <div className="owner-meta">
          <strong>Guided demo · Sample data</strong>
          <div className="owner-tools">
            <button onClick={restart}>Restart demo</button>
          </div>
        </div>
        <div className="owner-intro">
          <h1>Meet Scout.</h1>
          <p>
            Scout spotted an outdated setup guide. Check the proposed comment, then decide whether
            Scout can post it. Everything stays in this tab. No accounts are connected.
          </p>
        </div>
        <div className="owner-split">
          <div>
            {editing && state === 'pending' ? (
              <form
                className="owner-review"
                onSubmit={(event) => {
                  event.preventDefault();
                  const text = String(new FormData(event.currentTarget).get('body') ?? '');
                  if (!text.trim() || status(request, Date.now()) !== 'pending') return;
                  setRequest(sample(Date.now(), text));
                  setEditing(false);
                }}
              >
                <label>
                  New comment
                  <textarea required maxLength={2000} name="body" defaultValue={request.body} />
                </label>
                <p>Saving replaces the request and starts a fresh five-minute review.</p>
                <div className="owner-tools">
                  <button className="solid">Create new request</button>
                  <button type="button" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <Review
                request={request}
                now={now}
                busy={false}
                onDecision={(choice) =>
                  setRequest((previous) => decide(previous, choice, Date.now()))
                }
              >
                <button onClick={() => setEditing(true)}>Edit sample</button>
              </Review>
            )}
            <section className="owner-record" aria-live="polite">
              <h2>Activity</h2>
              {state === 'verified' ? (
                <>
                  <p>Approved once · Simulated publication verified</p>
                  <button aria-expanded={show} onClick={() => setShow(!show)}>
                    {show ? 'Hide' : 'Open'} sample receipt
                  </button>
                  {show && (
                    <div>
                      <p>GitHub · acme/docs #42 · Sample comment 1</p>
                      <blockquote>{request.body}</blockquote>
                    </div>
                  )}
                </>
              ) : (
                <p>
                  {state === 'pending' ? 'Waiting for your decision.' : 'No comment was published.'}
                </p>
              )}
              {request.revoked && <p>Access revoked. Future requests are blocked.</p>}
            </section>
          </div>
          <aside className="owner-access">
            <img width="86" height="104" src="/art/agent.webp" alt="" />
            <h2>Scout’s access</h2>
            <p>Docs assistant · Paired installation</p>
            <p>
              Read acme/docs and request one comment on issue #42. Each write needs your approval.
            </p>
            <p>
              Revoking blocks future work through onleash. Completed comments and independent access
              remain.
            </p>
            <button
              disabled={request.revoked}
              onClick={() => setRequest((previous) => decide(previous, 'revoke', Date.now()))}
            >
              {request.revoked ? 'Access revoked' : 'Revoke access'}
            </button>
          </aside>
        </div>
        <a className="owner-exit" href="/platform">
          Exit demo and open platform →
        </a>
      </main>
    </>
  );
}
