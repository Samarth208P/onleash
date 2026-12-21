// Freeze inputs and expected output independently of the summarizer under test.
// Add a new fixture when changing the comparison contract.
const source = '# Repository research\n\nThis project reads an approved public repository.';
const commit = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const researchFixture = {
  repository: 'owner/project',
  commit,
  source,
  evaluation: { task: 'repo-summary-v1', evaluator: 'readback-v1', runtime: '1.0' },
  expected: {
    result: 'passed',
    method: 'repo_summary_readback',
    summary: {
      commit,
      heading: 'Repository research',
      overview: 'This project reads an approved public repository.',
      readme_sha256: '61d7de2f973e833363984ed38e05007b9b7fabae9c7e371f69858a8b0a32c7bd',
    },
  },
  mismatches: [
    {
      name: 'different content',
      agentSource:
        '# Different repository\n\nThis result differs from the independently read source.',
    },
    { name: 'same visible summary with a trailing newline', agentSource: source + '\n' },
  ],
  rejected: {
    result: 'failed',
    method: 'repo_summary_readback',
    detail: { reason: 'summary_differs_from_source' },
  },
} as const;
