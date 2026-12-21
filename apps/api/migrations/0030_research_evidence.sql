-- Project only bounded, non-content facts for the remaining audit window.
CREATE TABLE platform_research_evidence (
  job_id uuid PRIMARY KEY REFERENCES platform_jobs(id) ON DELETE CASCADE,
  verified boolean NOT NULL,
  category text NOT NULL CHECK (category IN ('research','mismatch','unavailable')),
  runtime text CHECK (runtime ~ '^(unknown|[0-9]{1,4}[.][0-9]{1,4}([.][0-9]{1,4})?)$')
);

CREATE FUNCTION research_facts(status text, outcome jsonb, failure text)
RETURNS TABLE(verified boolean, category text, runtime text)
LANGUAGE sql IMMUTABLE AS $$
 SELECT coalesce(status='succeeded' AND outcome->>'method'='repo_summary_readback',false),
   CASE WHEN outcome #>> '{detail,reason}'='summary_differs_from_source' THEN 'mismatch'
        WHEN outcome->>'result'='unavailable' OR (outcome IS NULL AND failure='research_unavailable') THEN 'unavailable'
        ELSE 'research' END,
   CASE WHEN outcome->>'method'='repo_summary_readback'
     AND outcome #>> '{detail,evaluation,task}'='repo-summary-v1'
     AND outcome #>> '{detail,evaluation,evaluator}'='readback-v1'
     AND outcome #>> '{detail,evaluation,runtime}' ~ '^(unknown|[0-9]{1,4}[.][0-9]{1,4}([.][0-9]{1,4})?)$'
     AND ((status='succeeded' AND outcome->>'result'='passed')
       OR (status='failed' AND outcome->>'result'='failed' AND outcome #>> '{detail,reason}'='summary_differs_from_source'))
     THEN outcome #>> '{detail,evaluation,runtime}' END
$$;
