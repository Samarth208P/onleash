import type { PlatformJob } from '@onleash/shared';
import { z } from 'zod';

const summarySchema = z.object({
  summary: z.object({
    heading: z.string().max(200),
    overview: z.string().max(600),
    commit: z.string().regex(/^[a-f0-9]{40}$/),
    readme_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }),
});

/** Render only the bounded report fields, never arbitrary runtime detail or credentials. */
export function ResearchResult({ job }: { job: PlatformJob }) {
  const summary = summarySchema.safeParse(job.result?.detail?.proof);
  return (
    <div className="research-result" role="status">
      <h3>
        {job.state === 'succeeded'
          ? 'Research complete'
          : job.state === 'queued'
            ? 'Research queued'
            : job.state === 'running'
              ? 'Reading and verifying the repository'
              : job.state === 'cancelled'
                ? 'Research cancelled'
                : 'Research needs attention'}
      </h3>
      {['queued', 'running'].includes(job.state) && (
        <p>The worker is processing this job. You can return to this page to check its progress.</p>
      )}
      {job.error && <p>{job.error.replaceAll('_', ' ')}</p>}
      {job.state === 'succeeded' && summary.success && (
        <>
          <h4>{summary.data.summary.heading}</h4>
          <p>{summary.data.summary.overview}</p>
          <a
            href={`https://github.com/${job.repo}/tree/${summary.data.summary.commit}`}
            target="_blank"
            rel="noreferrer"
          >
            Inspect the source commit
          </a>
          <details>
            <summary>Research evidence</summary>
            <dl>
              <dt>Commit</dt>
              <dd>{summary.data.summary.commit}</dd>
              <dt>README digest</dt>
              <dd>{summary.data.summary.readme_sha256}</dd>
              <dt>Observed</dt>
              <dd>{job.result?.observed_at}</dd>
            </dl>
          </details>
        </>
      )}
      {job.state === 'succeeded' && (
        <p>
          This result confirms the repository research task. ENS identity and governed-account
          qualification are separate checks.
        </p>
      )}
      <small>
        Job {job.id} · Updated {new Date(job.updated_at).toLocaleString()}
      </small>
    </div>
  );
}
