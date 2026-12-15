'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PlatformJob } from '@onleash/shared';
import { disconnectEvent, useEventResource, startResearchJob, readResearchJob } from './actions';
import { ResearchResult } from './research-result';
export function ConnectDemo({
  connected,
  callback,
  failed,
  research,
  resource,
  initialJob,
  startFailed,
}: {
  connected: boolean;
  callback: boolean;
  failed: boolean;
  research: boolean;
  resource: string;
  initialJob: string;
  startFailed: boolean;
}) {
  const router = useRouter(),
    popup = useRef<Window | null>(null),
    [message, setMessage] = useState(
      startFailed
        ? 'Your agent is connected, but research was not confirmed. Choose Run repository research to retry the same operation.'
        : failed
          ? 'Connection failed or expired. Start again.'
          : '',
    ),
    [busy, setBusy] = useState(false),
    [job, setJob] = useState<PlatformJob | null>(null),
    [jobId, setJobId] = useState(initialJob),
    [jobError, setJobError] = useState('');
  const operation = useRef<string | null>(null);
  const connect = (run = false) => {
    const url = run ? '/connect/start?run=1' : '/connect/start';
    popup.current = window.open(url, 'leash-agent-connect', 'popup,width=720,height=900');
    if (!popup.current) window.location.assign(url);
  };
  useEffect(() => {
    if (!research || !connected || !jobId || jobError) return;
    if (job && !['queued', 'running'].includes(job.state)) return;
    let current = true;
    const timer = setTimeout(
      () => {
        void readResearchJob(jobId)
          .then((reply) => {
            if (!current) return;
            if (reply.ok) setJob(reply.job);
            else {
              setJob(null);
              setJobError(reply.error);
            }
          })
          .catch(() => {
            if (current) {
              setJob(null);
              setJobError('The connection was interrupted. Check the job again.');
            }
          });
      },
      job ? 3000 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [research, connected, jobId, job, jobError]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (
        event.origin === window.location.origin &&
        event.source === popup.current &&
        event.data?.type === 'leash-connected'
      )
        router.refresh();
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [router]);
  return (
    <section className="connection-workspace">
      {callback && connected ? (
        <>
          <h2>Your agent is connected.</h2>
          <p>
            {jobId
              ? 'Research is queued. Return to the event to follow its progress.'
              : 'Access is approved. Return to the event to start the task.'}
          </p>
          <button
            onClick={() => {
              if (window.opener) {
                window.opener.postMessage({ type: 'leash-connected' }, window.location.origin);
                window.close();
              } else router.replace('/connect');
            }}
          >
            Return to the event
          </button>
        </>
      ) : (
        <>
          {research && !connected && (
            <>
              <p>
                “Connect and run research” starts one public repository job after you approve
                access.
              </p>
              <button onClick={() => connect(true)}>Connect and run research</button>
            </>
          )}
          <button onClick={() => connect()}>Connect with onleash</button>
          {connected && (
            <>
              <p>
                Connection credential stored securely for this browser. Access is checked again for
                every operation.
              </p>
              {research ? (
                <div className="research-workspace">
                  <h2>Research this repository</h2>
                  <p>
                    <strong>{resource.replace(/^github:/, '')}</strong>
                  </p>
                  <p>
                    Read the public repository at a pinned commit and return a source-checked
                    summary. A new job uses one authorized call. No repository writes or wallet
                    transactions are requested.
                  </p>
                  <button
                    disabled={busy || Boolean(job && ['queued', 'running'].includes(job.state))}
                    onClick={async () => {
                      operation.current ??= crypto.randomUUID();
                      setBusy(true);
                      setJobError('');
                      try {
                        const reply = await startResearchJob(operation.current);
                        if (reply.ok) {
                          setJob(reply.job);
                          setJobId(reply.job.id);
                          operation.current = null;
                          setMessage('');
                        } else {
                          setJob(null);
                          setJobError(reply.error);
                        }
                      } catch {
                        setJobError('The job could not be confirmed. Retry the same operation.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {busy
                      ? 'Starting research…'
                      : job
                        ? 'Run repository research again'
                        : 'Run repository research'}
                  </button>
                  {jobError && <p role="alert">{jobError}</p>}
                  {jobError && jobId && (
                    <button
                      onClick={() => {
                        setJob(null);
                        setJobError('');
                      }}
                    >
                      Check job again
                    </button>
                  )}
                  {job && <ResearchResult job={job} />}
                </div>
              ) : (
                <button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const r = await useEventResource();
                      setMessage(r.ok ? (r.content ?? 'Authorized.') : (r.error ?? 'Denied.'));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {busy ? 'Checking permissions…' : 'Read protected event resource'}
                </button>
              )}
              <button
                onClick={async () => {
                  await disconnectEvent();
                  setJob(null);
                  setJobId('');
                  setJobError('');
                  setMessage(
                    'Local credential removed. Revoke the connection in onleash to stop all access.',
                  );
                  router.refresh();
                }}
              >
                Disconnect this browser
              </button>
            </>
          )}
        </>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
