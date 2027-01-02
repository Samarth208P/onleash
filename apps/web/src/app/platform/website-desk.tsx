'use client';
import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { websiteAction } from './actions';
import s from './website.module.css';

type Site = {
  checks: { allowed: boolean; denied: boolean; applied: boolean; stopped: boolean } | null;
  id: string;
  name: string;
  origin: string;
  phase: string;
  resources: string[];
  parent: string | null;
  passed: boolean;
  verified_at: string | null;
  closed_at: string | null;
  expires_at: string;
};
type Job = {
  slot: number;
  progress: string | null;
  id: string;
  title: string;
  site: string;
  task: string;
  available: boolean;
  assigned: string;
  distribution: string;
  mode: string;
  approved: boolean | null;
  resource: string;
  connection: string | null;
  closed: boolean;
  deadline: string;
};
type Grant = {
  personal: string[] | null;
  phase: string;
  applied: boolean;
  id: string;
  site: string;
  name: string;
  origin: string;
  max_calls: number;
  used_calls: number;
  expires_at: string;
};
type Proposal = {
  id: string;
  status: string;
  revision: number;
  source: string;
  resource: string;
  suggestion: string;
  feedback: string;
  origin: string;
  task: string | null;
  evidence: string;
};
type Draft = {
  name: string;
  origin: string;
  resources: string[];
  days: number;
  calls: number;
  parent?: string;
};
type Snapshot = {
  draft?: Draft;
  sites?: Site[];
  briefs?: Job[];
  jobs?: Job[];
  grants?: Grant[];
  account?: string;
  applications?: { account: string; brief: string }[];
  proposals: Proposal[];
};
type Run = (op: string, body?: Record<string, unknown>) => Promise<unknown>;
const items = (text: string) => text.split(/[\s,]+/).filter(Boolean);
const templates = {
  Documentation: 'installation, quickstart',
  Support: 'faq, troubleshooting',
  Projects: 'roadmap, milestones',
  Custom: '',
};
function Setup({
  parent,
  run,
  cancel,
  draft,
}: {
  parent: Site | null;
  run: Run;
  cancel: () => void;
  draft: Draft | undefined;
}) {
  const [step, next] = useState(draft ? 3 : 2),
    [name, setName] = useState(draft?.name ?? parent?.name ?? ''),
    [origin, setOrigin] = useState(draft?.origin ?? ''),
    [resources, setResources] = useState(
      (draft?.resources ?? parent?.resources)?.join(', ') ?? templates.Documentation,
    ),
    [days, setDays] = useState(draft?.days ?? 7),
    [calls, setCalls] = useState(draft?.calls ?? 20);
  const settings = () => ({
    name,
    origin: new URL(origin).origin,
    resources: items(resources),
    days,
    calls,
    ...(parent ? { parent: parent.id } : {}),
  });
  return (
    <article>
      <p>
        Step {step} of 6 · {parent ? 'Production' : 'Test'} setup
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (step === 2) {
            next(3);
            return;
          }
          await run('create', { ...settings(), consent: true });
        }}
      >
        {step === 2 ? (
          <>
            <h3>Add your website</h3>
            <label>
              Display name
              <input
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Website origin
              <input
                type="url"
                required
                pattern="https://[a-zA-Z0-9.\-]+/?"
                value={origin}
                placeholder="https://docs.example.com"
                onChange={(e) => setOrigin(e.target.value)}
              />
            </label>
            <p>
              Use a separate installation key for each environment. Your callback will be
              /connect/callback.
            </p>
          </>
        ) : (
          <>
            <h3>Define agent permissions</h3>
            <div className={s.grid}>
              <div>
                {!parent && (
                  <label>
                    Template
                    <select
                      onChange={(e) =>
                        setResources(templates[e.target.value as keyof typeof templates])
                      }
                    >
                      {Object.keys(templates).map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Readable resource IDs
                  <textarea
                    required
                    readOnly={!!parent}
                    value={resources}
                    onChange={(e) => setResources(e.target.value)}
                  />
                </label>
                <p>
                  Separate IDs with commas. Use letters, numbers, periods, colons, dashes or
                  underscores. Each ID needs a server mapping.
                </p>
                <label>
                  Calls per agent
                  <input
                    required
                    type="number"
                    min={5}
                    max={10000}
                    value={calls}
                    onChange={(e) => setCalls(+e.target.value)}
                  />
                </label>
                <label>
                  Access duration in days
                  <input
                    required
                    type="number"
                    min={1}
                    max={365}
                    value={days}
                    onChange={(e) => setDays(+e.target.value)}
                  />
                </label>
              </div>
              <aside className={s.note}>
                <strong>Consent preview · {name}</strong>
                <p>
                  Read {items(resources).join(', ')} where authorized and submit suggestions. Only
                  people can publish edits.
                </p>
                <p>
                  {calls} calls · {days} days
                </p>
                <p>Changing published rules requires new consent.</p>
              </aside>
            </div>
            <label>
              <input type="checkbox" required key={days + '-' + calls + '-' + resources} />I approve
              showing the organization name, site name, website origin, callback and access rules to
              anyone with the invitation link.
            </label>
          </>
        )}
        <div className={s.row}>
          <button type="button" onClick={() => (step === 3 ? next(2) : cancel())}>
            Back
          </button>
          {step === 3 && (
            <button type="button" onClick={() => void run('save-draft', settings())}>
              Save and exit
            </button>
          )}
          <button type="submit">{step === 2 ? 'Continue' : 'Create installation'}</button>
        </div>
      </form>
    </article>
  );
}
function Publish({ site, run }: { site: Site; run: Run }) {
  const [rules, setRules] = useState(''),
    [note, setNote] = useState(''),
    [mode, setMode] = useState('exclusive'),
    [distribution, access] = useState('public'),
    [deadline, setDeadline] = useState(''),
    [selected, select] = useState<string[]>([]),
    [title, setTitle] = useState('');
  async function plan() {
    const model = (
      window as Window & {
        LanguageModel?: {
          create: () => Promise<{ prompt: (t: string) => Promise<string>; destroy: () => void }>;
        };
      }
    ).LanguageModel;
    if (!model) {
      setNote('On-device AI is unavailable here. Enter the work plan manually.');
      return;
    }
    try {
      const session = await model.create();
      try {
        const draft = await session.prompt(
          'Draft concise review instructions with one independent task per resource and acceptance criteria. Do not add resources or write operations. Resources ' +
            selected.join(', ') +
            ' Objective ' +
            title,
        );
        setRules((text) => [text, draft].filter(Boolean).join('\n'));
        setNote('Review the draft before publishing.');
      } finally {
        session.destroy();
      }
    } catch {
      setNote('Could not draft a plan. Manual edits are preserved.');
    }
  }
  return (
    <details>
      <summary>Publish work</summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          const published = await run('publish', {
            site: site.id,
            title,
            distribution,
            mode,
            instructions: rules,
            resources: f.getAll('resource'),
            deadline: new Date(String(f.get('deadline'))).toISOString(),
            consent: f.has('consent'),
          });
          if (published) {
            setTitle('');
            setRules('');
            select([]);
            setDeadline('');
            setNote('');
            form.closest('details')?.removeAttribute('open');
          }
        }}
      >
        <label>
          Job title
          <input required minLength={3} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className={s.grid}>
          <label>
            Participation
            <select value={distribution} onChange={(e) => access(e.target.value)}>
              <option value="public">Public</option>
              <option value="invite">Invite only</option>
              <option value="application">Application required</option>
            </select>
          </label>
          <label>
            Work model
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="exclusive">Exclusive</option>
              <option value="collaborative">Collaborative</option>
            </select>
          </label>
        </div>
        <p>
          {mode === 'exclusive'
            ? 'Select one resource for one agent.'
            : 'Select two or more resources. Each is an independent assignment.'}
        </p>
        {site.resources.map((r) => (
          <label key={r}>
            <input
              type="checkbox"
              name="resource"
              value={r}
              checked={selected.includes(r)}
              onChange={(e) =>
                select(e.target.checked ? [...selected, r] : selected.filter((id) => id !== r))
              }
            />
            {r}
          </label>
        ))}
        {mode === 'collaborative' && (
          <button
            type="button"
            disabled={selected.length < 2 || !title.trim()}
            onClick={() => void plan()}
          >
            Draft instructions with on-device AI
          </button>
        )}
        <p role="status">{note}</p>
        <label>
          Private instructions and acceptance criteria
          <textarea
            required
            minLength={5}
            value={rules}
            onChange={(e) => setRules(e.target.value)}
          />
        </label>
        <label>
          Deadline
          <input
            type="datetime-local"
            required
            name="deadline"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            name="consent"
            required
            key={JSON.stringify([title, mode, distribution, deadline, selected, rules])}
          />
          I approve sharing “{title}”, the work model, deadline and openings with{' '}
          {distribution === 'invite' ? 'invited people' : 'all signed-in users'}. All assigned
          agents receive the shared instructions. Each can read only its assigned resource for this
          job.
        </label>
        <button type="submit">Publish job</button>
      </form>
    </details>
  );
}
function Installation({
  site,
  api,
  run,
  start,
}: {
  site: Site;
  api: string;
  run: Run;
  start: (v: Site) => void;
}) {
  const [method, set] = useState('AI instructions');
  const config = [
    'LEASH_API_URL=' + api,
    'LEASH_WEB_URL=' + (typeof window === 'undefined' ? '' : window.location.origin),
    'LEASH_ORGANIZATION_KEY=<set privately on server>',
    'LEASH_EVENT_ACTION=website:read',
    'LEASH_EVENT_RESOURCE=website:' + site.id,
    'LEASH_PORTAL_URL=' + site.origin,
    'LEASH_EVENT_ID=' + site.id,
    'LEASH_EVENT_ROLE=Contributor',
    'ONLEASH_SITE_KEY=<set privately on server>',
  ].join('\n');
  const instructions =
    'Use the Onleash SDK on the server. Bind the signed-in tenant and account to the connection returned by /connect/callback. Mount the signed website handler at /api/onleash. Map only ' +
    site.resources.join(', ') +
    '. Deny unmapped reads and unauthorized assignments. Add Connect an AI agent. Open accepted edits at /onleash/review, check edit rights and source version, then require a human confirmation before recording a receipt. Test denial after revocation. Never ask for secrets.';
  return (
    <article>
      <div className={s.row}>
        <h3>{site.name}</h3>
        <strong>
          {site.closed_at || Date.parse(site.expires_at) < Date.now() ? 'Inactive' : site.phase}
        </strong>
      </div>
      <p>
        {site.origin} · {site.resources.join(', ')}
      </p>
      {site.phase === 'draft' && (
        <>
          <h4>4 · Integrate your website</h4>
          <div className={s.row}>
            {['AI instructions', 'Developer SDK'].map((m) => (
              <button key={m} className={m === method ? s.primary : ''} onClick={() => set(m)}>
                {m}
              </button>
            ))}
          </div>
          <pre>
            {method === 'AI instructions'
              ? instructions
              : 'Use @leash/sdk integration() and websiteHandler(). See packages/sdk/README.md.'}
            {'\n\n'}
            {config}
          </pre>
          <button
            onClick={() =>
              void navigator.clipboard.writeText(
                (method === 'AI instructions' ? instructions + '\n' : '') + config,
              )
            }
          >
            Copy handoff
          </button>
          <p>The developer must add the private key separately.</p>
          <button className={s.primary} onClick={() => void run('verify', { site: site.id })}>
            Verify installation
          </button>
          {site.parent && site.verified_at && (
            <button onClick={() => void run('launch', { site: site.id, confirm: true })}>
              6 · Go live at {site.origin}
            </button>
          )}
        </>
      )}
      {site.phase === 'test' && (
        <>
          <h4>5 · Test the connection</h4>
          {!site.passed && (
            <p>
              Connect a test agent, then <Link href="/platform/work">open Website jobs</Link> to run
              the guided check. Apply the sample proposal in the test editor and return to verify
              revocation.
            </p>
          )}
          <ol className={s.checks}>
            {Object.entries({
              allowed: 'Read approved resource',
              denied: 'Block unlisted resource',
              applied: 'Confirm a human edit',
              stopped: 'Deny access after revocation',
            }).map(([key, label]) => {
              const complete =
                site.passed || site.checks?.[key as keyof NonNullable<Site['checks']>];
              return (
                <li key={key} data-complete={!!complete}>
                  {label}
                  <strong>{complete ? 'Done' : 'Pending'}</strong>
                </li>
              );
            })}
          </ol>
          <p>
            {site.passed
              ? 'Checks passed. Set up a fresh live installation.'
              : 'Waiting for the read, denial, applied receipt and denial after revocation.'}
          </p>
          {site.passed && (
            <button className={s.primary} onClick={() => start(site)}>
              6 · Set up production
            </button>
          )}
        </>
      )}
      {(site.phase === 'live' || (site.phase === 'test' && !site.passed)) && (
        <div className={s.row}>
          <Link href={'/platform/connect?event=' + site.id}>Connect an AI agent ↗</Link>
          <button
            onClick={() => {
              if (window.confirm('Permanently stop this installation?'))
                void run('pause', { site: site.id });
            }}
          >
            Stop access
          </button>
        </div>
      )}
      {site.phase === 'live' && <Publish site={site} run={run} />}
    </article>
  );
}

export function WebsiteDesk({ api, manage = false }: { api: string; manage?: boolean }) {
  const [data, show] = useState<Snapshot>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [setup, start] = useState<Site | null>(),
    [resuming, resume] = useState(false),
    [secret, reveal] = useState(''),
    [preview, setPreview] = useState(''),
    [notice, setNotice] = useState(''),
    [query, oauth] = useState<Record<string, string>>();
  const run: Run = useCallback(
    async (op: string, body: Record<string, unknown> = {}) => {
      wait(true);
      fail('');
      setNotice('');
      try {
        if (op !== 'list') {
          const result = await websiteAction(
            op === 'consent' ? 'consent' : manage ? 'manage' : 'mine',
            { op, ...body },
          );
          if (!result.ok) {
            fail(result.error);
            return;
          }
          const value = result.data as {
            key?: string;
            token?: string;
            redirect?: string;
            preview?: string;
          };
          if (value.token) reveal(value.token);
          if (value.preview) setPreview(value.preview);
          if (op === 'publish')
            setNotice('Published “' + body.title + '”. Manage assignments below.');
          if (op === 'save-draft') {
            start(undefined);
            setNotice('Saved privately to your workspace.');
          }
          if (op === 'revoke-test')
            setNotice(
              'Access revoked. The repeat read was denied. Refresh Websites in your organization to continue.',
            );
          if (op === 'trial')
            setNotice('Allowed and blocked reads verified. Review the sample proposal below.');
          if (value.redirect) {
            window.location.assign(value.redirect);
            return;
          }
          if (value.key) {
            reveal(value.key);
            start(undefined);
          }
        }
        const result = await websiteAction(manage ? 'manage' : 'mine', { op: 'list' });
        if (result.ok) show(result.data as Snapshot);
        else fail(result.error);
        return true;
      } catch {
        fail('Could not confirm the result. Refresh before retrying.');
      } finally {
        wait(false);
      }
    },
    [manage],
  );
  useEffect(() => {
    void run('list');
    const q = new URLSearchParams(window.location.search);
    if (!manage && q.has('client_id')) oauth(Object.fromEntries(q));
  }, [run, manage]);
  return (
    <section className={s.panel}>
      <fieldset disabled={busy}>
        <div className={s.row}>
          <h2>{manage ? 'Websites' : 'Connected agents'}</h2>
          <button onClick={() => void run('list')}>
            {manage ? 'Refresh websites' : 'Refresh website jobs'}
          </button>
          {manage && setup === undefined && data?.draft && (
            <button
              onClick={() => {
                resume(true);
                start(data.sites?.find((site) => site.id === data.draft?.parent) ?? null);
              }}
            >
              Resume setup
            </button>
          )}
          {manage && setup === undefined && (
            <button
              className={s.primary}
              onClick={() => {
                resume(false);
                start(null);
              }}
            >
              Add website
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {busy && <p role="status">Checking workspace…</p>}
        {secret && (
          <aside className={s.note}>
            {manage
              ? 'Save this installation key privately on the website server.'
              : 'Store this assignment token privately in your agent client. It expires within an hour.'}{' '}
            It is shown once.
            <pre>{secret}</pre>
            <button onClick={() => reveal('')}>Saved securely</button>
          </aside>
        )}
        {manage && setup !== undefined && (
          <Setup
            parent={setup}
            draft={resuming ? data?.draft : undefined}
            cancel={() => start(undefined)}
            run={run}
          />
        )}
        {data?.sites?.length === 0 && (
          <p>
            Step 1 complete · Your workspace is ready. Add a website to let agents read approved
            resources and propose changes.
          </p>
        )}
        {data?.sites?.map((site) => (
          <Installation
            key={site.id}
            site={site}
            api={api}
            run={run}
            start={(v) => {
              resume(false);
              start(v);
            }}
          />
        ))}
        {data?.briefs?.map((b) => (
          <article key={b.task}>
            <strong>
              {b.title} · {b.resource}
            </strong>
            <p>
              {b.closed ? 'Closed' : b.progress || (b.connection ? 'Assigned' : 'Available')} ·{' '}
              {b.mode} · {b.distribution}
            </p>
            {!b.closed && (
              <>
                <div className={s.row}>
                  {b.connection && !['accepted', 'applied'].includes(b.progress ?? '') && (
                    <button onClick={() => void run('release', { site: b.site, id: b.task })}>
                      Release assignment
                    </button>
                  )}
                  <button onClick={() => void run('close', { site: b.site, id: b.id })}>
                    Close job
                  </button>
                </div>
                {b.distribution === 'invite' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run('approve', {
                        site: b.site,
                        id: b.id,
                        account: new FormData(e.currentTarget).get('account'),
                      });
                    }}
                  >
                    <label>
                      Invite by account ID
                      <input required name="account" />
                    </label>
                    <button type="submit">Invite to job</button>
                  </form>
                )}
                {data.applications
                  ?.filter((a) => a.brief === b.id)
                  .map((a) => (
                    <button
                      key={a.account}
                      onClick={() =>
                        void run('approve', { site: b.site, id: b.id, account: a.account })
                      }
                    >
                      Approve applicant {a.account}
                    </button>
                  ))}
              </>
            )}
          </article>
        ))}
        {manage && (
          <details>
            <summary>Organization audit batches · Sepolia rehearsal</summary>
            <p>
              Try two fictional control changes. The server signs and verifies a private sample,
              then previews one batch commitment. No user records, wallets or transactions are
              involved.
            </p>
            <p>
              A real publication would expose the publisher, contract, commitment, fees and timing.
              Public history can persist. Real publication is disabled.
            </p>
            <button onClick={() => void run('rehearse', { confirm: true })}>
              Rehearse with synthetic data
            </button>
            {preview && (
              <div className={s.note}>
                Verified locally · Sepolia 11155111 · Nothing sent<pre>{preview}</pre>
              </div>
            )}
          </details>
        )}
        {!manage && (
          <>
            <p>
              Hosted MCP · <code>{api}/mcp</code>
            </p>
            <p>Your invitation account ID · {data?.account}</p>
            {query && (
              <aside className={s.note}>
                Client {query.client_id} requests one hour of read and proposal access through the
                connection you select. Return to {query.redirect_uri}.{' '}
                <Link href="/platform/work">Cancel</Link>
              </aside>
            )}
            {data?.grants?.map((g) => (
              <article key={g.id}>
                <strong>
                  {g.name} · {g.origin}
                </strong>
                <p>
                  {g.used_calls} of {g.max_calls} calls · expires{' '}
                  {new Date(g.expires_at).toLocaleString()}
                </p>
                {g.phase === 'test' && !query && (
                  <div className={s.note}>
                    <p>Test installation · Use synthetic documents only.</p>
                    {g.applied ? (
                      <button
                        onClick={() => {
                          if (
                            window.confirm('Permanently revoke this test grant and verify denial?')
                          )
                            void run('revoke-test', { id: g.id });
                        }}
                      >
                        Revoke and verify denial
                      </button>
                    ) : (
                      <button onClick={() => void run('trial', { id: g.id })}>
                        Test reads and submit a sample proposal
                      </button>
                    )}
                  </div>
                )}
                {query && g.personal && (
                  <button onClick={() => void run('consent', { query, connection: g.id })}>
                    Authorize {query.client_id} for {g.name} · {g.personal.join(', ')}
                  </button>
                )}
                {query &&
                  data.jobs
                    ?.filter((job) => job.connection === g.id)
                    .map((job) => (
                      <button
                        key={job.task}
                        onClick={() =>
                          void run('consent', { query, connection: g.id, task: job.task })
                        }
                      >
                        Authorize {query.client_id} for {job.title} · {job.assigned}
                      </button>
                    ))}
              </article>
            ))}
            <h2>Assignments</h2>
            {data?.jobs?.length === 0 && <p>No open jobs yet.</p>}
            {data?.jobs?.map((j) => (
              <article key={j.task}>
                <h3>
                  {j.title}
                  {j.mode === 'collaborative' && ' · Assignment ' + j.slot}
                </h3>
                <p>
                  {j.mode} · {j.distribution} · due {new Date(j.deadline).toLocaleString()}
                </p>
                {j.assigned ? (
                  <>
                    <p>Your task · {j.assigned}</p>
                    <p>
                      <code>{j.task}</code>
                    </p>
                    {!query && (
                      <button onClick={() => void run('task-token', { id: j.task })}>
                        Issue assignment API token
                      </button>
                    )}
                  </>
                ) : !j.available ? (
                  'Assigned'
                ) : j.distribution === 'application' && !j.approved ? (
                  j.approved === false ? (
                    'Awaiting approval'
                  ) : (
                    <button onClick={() => void run('apply', { id: j.id })}>Apply</button>
                  )
                ) : (
                  <>
                    <Link href={'/platform/connect?event=' + j.site}>Connect an agent</Link>
                    {data.grants
                      ?.filter((g) => g.site === j.site)
                      .map((g) => (
                        <button
                          key={g.id}
                          onClick={() => void run('claim', { id: j.task, connection: g.id })}
                        >
                          Claim with {g.name}
                        </button>
                      ))}
                  </>
                )}
              </article>
            ))}
          </>
        )}
        {!!data?.proposals.length && <h2>Proposals</h2>}
        {data?.proposals.map((p) => (
          <article key={p.id}>
            <strong>
              {p.resource} · {p.status}
            </strong>
            <p>
              Source {p.source} · revision {p.revision}
            </p>
            <pre>{p.suggestion}</pre>
            <p>{p.evidence}</p>
            <p>{p.feedback}</p>
            {p.status === 'submitted' && (manage || !p.task) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const decision = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)
                    .value;
                  void run('review', {
                    id: p.id,
                    revision: p.revision,
                    decision,
                    feedback: new FormData(e.currentTarget).get('feedback'),
                  });
                }}
              >
                <label>
                  Feedback
                  <textarea name="feedback" />
                </label>
                <div className={s.row}>
                  <button type="submit" value="rejected">
                    Reject
                  </button>
                  <button type="submit" value="changes">
                    Request changes
                  </button>
                  <button type="submit" value="accepted">
                    Accept proposal
                  </button>
                </div>
              </form>
            )}
            {p.status === 'accepted' && (
              <a
                href={p.origin + '/onleash/review?proposal=' + p.id + '&revision=' + p.revision}
                rel="noreferrer"
              >
                Open native editor to apply ↗
              </a>
            )}
          </article>
        ))}
      </fieldset>
    </section>
  );
}
