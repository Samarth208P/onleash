// Synthetic contract examples shared by the API parsers and web audience checks.
const id = '323b111e-262a-4f5c-9a2f-3097d9e3368d';
const activation = { review: id, repository_id: 7, issues: true, comments: false };
const comment = {
  connection_id: id,
  access_token: 'x'.repeat(43),
  repo: 'example/project',
  action: 'github:comment',
  issue: 7,
  body: 'Reviewed',
};
const decision = { digest: 'a'.repeat(64), decision: 'approve' };
const resolution = { outcome: 'inconclusive', evidence: 'No exact match' };
export const platformFixtures = [
  {
    contract: 'organization',
    path: '/organizations',
    valid: { name: 'Example' },
    invalid: [{ name: ' ' }, { name: 'Example', role: 'owner' }],
  },
  {
    contract: 'activation',
    path: '/organizations/' + id + '/github/activate',
    valid: activation,
    invalid: [
      { ...activation, repository_id: 0 },
      { ...activation, comments: 'true' },
      { ...activation, admin: true },
    ],
  },
  {
    contract: 'proposal',
    path: '/actions',
    valid: comment,
    invalid: [
      { ...comment, issue: 0 },
      { ...comment, body: ' ' },
      { ...comment, action: 'github:repo' },
      { ...comment, approved: true },
    ],
  },
  {
    contract: 'decision',
    path: '/actions/' + id + '/decision',
    valid: decision,
    invalid: [
      { ...decision, digest: 'short' },
      { ...decision, decision: 'retry' },
      { ...decision, body: 'Changed' },
    ],
  },
  {
    contract: 'resolution',
    path: '/owner/action-reviews/' + id,
    valid: resolution,
    invalid: [
      { ...resolution, evidence: ' ' },
      { ...resolution, outcome: 'retry' },
      { ...resolution, retry: true },
    ],
  },
] as const;
