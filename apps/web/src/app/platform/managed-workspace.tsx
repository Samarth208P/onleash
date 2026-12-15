'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlatformCapabilities, PlatformJob } from '@onleash/shared';
import { openOwnedOrganization, platformRead, platformWrite } from './actions';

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
      <summary>Service configuration</summary>
      <p>
        Configuration enables a workflow. A completed task and current evidence establish its
        outcome. Live identity publication still needs separate approval.
      </p>
      {error ? (
        <p role="alert">Configuration could not be checked. {error}</p>
      ) : state ? (
        <dl className="readiness-list">
          {[
            ['Organization creation', state.organization_signup],
            ['Managed agent creation', state.managed_agents],
            ['Repository research jobs', state.research_jobs],
            ['GitHub verification adapter', state.qualification.github],
            ['Qualification runtime', state.qualification.runtime],
            ['Qualification chain reads', state.qualification.chain_reads],
          ].map(([label, configured]) => (
            <div key={String(label)}>
              <dt>{label}</dt>
              <dd>{configured ? 'Configured' : 'Setup required'}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p role="status">Checking configuration…</p>
      )}
      <p className="platform-muted">
        Participant GitHub sign-in also requires the web app’s OAuth configuration.
      </p>
    </details>
  );
}

export function ManagedAgent({
  done,
  onRegister,
}: {
  done: () => Promise<void>;
  /** Offered when managed agents are not configured. */
  onRegister?: () => void;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const operation = useRef<{ key: string; body: string } | null>(null);
  useEffect(() => {
    void platformRead('/capabilities', 'public').then((r) => {
      if (r.ok) setEnabled((r.data as PlatformCapabilities).managed_agents);
      else setError(r.error);
    });
  }, []);
  return (
    <div>
      <p>
        onleash manages this agent’s signing key and runtime. It can run bounded research against a
        public GitHub repository after you approve an event with research access.
      </p>
      <p className="platform-muted">
        No private key to copy. ENS publication, private repository access and wallet transactions
        require their own qualification workflow.
      </p>
      {enabled === false ? (
        <p role="status">
          Managed agents need runtime configuration. Until your administrator completes setup, you
          can register an existing agent instead.
        </p>
      ) : null}
      {enabled === false && onRegister ? (
        <div className="platform-actions">
          <button type="button" className="btn black" onClick={onRegister}>
            Register an existing agent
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
              await done();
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
          <button className="btn black" disabled={busy || enabled !== true}>
            {busy ? 'Creating agent…' : 'Create managed agent'}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

type Organization = { organization_id: string; name: string };
export function OwnedOrganizations() {
  const [items, setItems] = useState<Organization[]>([]),
    [created, setCreated] = useState<
      (Organization & { api_key: string; rotated?: boolean }) | null
    >(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await platformRead('/organizations', 'owner');
    if (r.ok) setItems((r.data as { items: Organization[] }).items);
    else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const open = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      const r = await openOwnedOrganization(id);
      if (!r.ok) throw Error(r.error);
      // Reload the organization page's client session after switching organizations.
      window.location.assign('/platform/organizations');
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <section className="platform-section">
      <h2>Your organizations</h2>
      <p>Create a workspace with your signed-in wallet. You remain its administrator.</p>
      {created && (
        <div className="platform-note">
          <h3>
            {created.rotated
              ? `New integration key for ${created.name}`
              : `${created.name} is ready`}
          </h3>
          <p>
            Save this organization API key in your server’s secret store. It is shown once and
            authorizes backend integrations. Never put it in browser code or an agent prompt.
          </p>
          <pre className="platform-code">{created.api_key}</pre>
          <button className="btn black" onClick={() => setCreated(null)}>
            I saved the key. Hide it.
          </button>
        </div>
      )}
      {items.map((org) => (
        <div className="platform-row" key={org.organization_id}>
          <strong>{org.name}</strong>
          <div className="platform-actions">
            <button
              className="btn black"
              disabled={busy}
              onClick={() => void open(org.organization_id)}
            >
              Open {org.name}
            </button>
            <button
              className="btn"
              disabled={busy || Boolean(created)}
              onClick={async () => {
                if (
                  !window.confirm(
                    `Replace ${org.name}'s integration key? Existing server integrations and organization sessions will stop working until you configure the new key.`,
                  )
                )
                  return;
                setBusy(true);
                setError('');
                try {
                  const r = await platformWrite(
                    `/organizations/${org.organization_id}/key`,
                    'owner',
                  );
                  if (!r.ok) throw Error(r.error);
                  setCreated({ ...org, ...(r.data as { api_key: string }), rotated: true });
                } catch (e) {
                  setError(message(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Rotate integration key
            </button>
          </div>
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
        <button className="btn black" disabled={busy || Boolean(created)}>
          {busy ? 'Working…' : 'Create organization'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function OwnerJobs() {
  const [jobs, setJobs] = useState<PlatformJob[]>([]),
    [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await platformRead('/owner/jobs', 'owner');
    if (r.ok) {
      setJobs((r.data as { items: PlatformJob[] }).items);
      setError('');
    } else setError(r.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!jobs.some((job) => job.state === 'queued' || job.state === 'running')) return;
    const timer = setTimeout(() => void load(), 5000);
    return () => clearTimeout(timer);
  }, [jobs, load]);
  return (
    <section className="platform-section">
      <div className="platform-section-head">
        <h2>Research jobs</h2>
        <button type="button" className="btn small" onClick={() => void load()}>
          Refresh jobs
        </button>
      </div>
      <p>
        Start a job in the receiving app after approving research access. Connecting an agent alone
        does not run a task.
      </p>
      {error && <p role="alert">{error}</p>}
      {!jobs.length ? (
        <p>
          No jobs yet. Approve a research event, then choose “Run repository research” in the app.
        </p>
      ) : (
        jobs.map((job) => (
          <article className="platform-row" key={job.id}>
            <h3>{job.repo}</h3>
            <p>
              {job.state.replaceAll('_', ' ')} · {new Date(job.created_at).toLocaleString()}
            </p>
            {job.error && <p>{job.error.replaceAll('_', ' ')}</p>}
            {['queued', 'running'].includes(job.state) && (
              <button
                className="btn"
                onClick={async () => {
                  const r = await platformWrite(`/owner/jobs/${job.id}/cancel`, 'owner');
                  if (!r.ok) setError(r.error);
                  else await load();
                }}
              >
                Cancel job
              </button>
            )}
            <code>{job.id}</code>
          </article>
        ))
      )}
    </section>
  );
}
