import type { Database } from './database.js';

// Maintenance only. Never expose the hold decision through an HTTP request.
export async function researchRetention(
  sql: Database,
  organization: string,
  options: { mode?: 'preview' | 'apply'; batch?: number; hold?: boolean } = {},
) {
  const { mode = 'preview', batch = 100, hold = true } = options;
  if (!Number.isInteger(batch) || batch < 1 || batch > 500) throw Error('Invalid retention batch');
  const apply = mode === 'apply';
  if (apply && hold !== false) throw Error('Workspace hold review required');
  return sql.begin(async (tx) => {
    if (apply) {
      const [access] =
        await tx`SELECT has_table_privilege(current_user,'platform_research_evidence','INSERT')
        AND has_table_privilege(current_user,'platform_research_evidence','DELETE') AS allowed`;
      if (!access?.allowed) throw Error('Maintenance access required');
    }
    const jobs = await tx<{ id: string }[]>`SELECT id FROM platform_jobs
      WHERE organization_id=${organization} AND state IN ('succeeded','failed','cancelled')
        AND finished_at<=now()-interval '336 hours' AND result IS NOT NULL
      ORDER BY finished_at,id LIMIT ${batch} ${apply ? tx`FOR UPDATE SKIP LOCKED` : tx``}`;
    const expired = await tx<{ job_id: string }[]>`SELECT e.job_id FROM platform_research_evidence e
      JOIN platform_jobs j ON j.id=e.job_id WHERE j.organization_id=${organization}
        AND j.finished_at<=now()-interval '720 hours'
      ORDER BY j.finished_at,j.id LIMIT ${batch} ${apply ? tx`FOR UPDATE OF j,e SKIP LOCKED` : tx``}`;
    if (apply && jobs.length) {
      const ids = jobs.map((row) => row.id);
      await tx`INSERT INTO platform_research_evidence(job_id,verified,category,runtime)
        SELECT j.id,f.verified,f.category,f.runtime FROM platform_jobs j
        CROSS JOIN LATERAL research_facts(j.state,j.result,j.error) f
        WHERE j.organization_id=${organization} AND j.id IN ${tx(ids)}
        AND j.finished_at>now()-interval '720 hours'`;
      await tx`UPDATE platform_jobs SET result=NULL WHERE organization_id=${organization} AND id IN ${tx(ids)}`;
    }
    if (apply && expired.length)
      await tx`DELETE FROM platform_research_evidence WHERE job_id IN ${tx(expired.map((row) => row.job_id))}`;
    return { applied: apply, results: jobs.length, evidence: expired.length };
  });
}
