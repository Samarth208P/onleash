import { z } from 'zod';
import { actionRetention } from './action-retention.js';
import { archiveRetention } from './archive-retention.js';
import { bindingRetention } from './binding-retention.js';
import { checkHistoryRetention } from './check-history-retention.js';
import { agentAuditRetention, connectionAuditRetention } from './agent-audit-retention.js';
import { assertMigrationReady, type Database } from './database.js';
import { controlRetention } from './control-retention.js';
import { decisionRetention } from './decision-retention.js';
import { deliveryRetention, webhookTargetRetention } from './delivery-retention.js';
import { dispatchRetention } from './dispatch-retention.js';
import { jobRetention } from './job-retention.js';
import { keyRetention } from './key-retention.js';
import { profileRetention } from './profile-retention.js';
import { participantGithubRetention } from './participant-github-retention.js';
import {
  approvalHistoryRetention,
  approvalSetupRetention,
  consentRetention,
  finalReportRetention,
  requestContentRetention,
  qualificationRetention,
} from './qualification-retention.js';
import { receiptRetention } from './receipt-retention.js';
import { recoveryRetention, suppressionReview } from './recovery-retention.js';
import { researchRetention } from './research-retention.js';
import { eventRetention, grantRetention } from './retention-grant.js';
import { teamRetention } from './team-retention.js';
import { usageRetention } from './usage-retention.js';

const workspaceJobs = {
  'approval-history': approvalHistoryRetention,
  'approval-setup': approvalSetupRetention,
  'participant-github': participantGithubRetention,
  archives: archiveRetention,
  bindings: bindingRetention,
  checks: checkHistoryRetention,
  'final-reports': finalReportRetention,
  'request-content': requestContentRetention,
  consents: consentRetention,
  controls: controlRetention,
  events: eventRetention,
  usage: usageRetention,
  team: teamRetention,
  deliveries: deliveryRetention,
  'webhook-targets': webhookTargetRetention,
  research: researchRetention,
  qualification: qualificationRetention,
  dispatch: dispatchRetention,
};
const scopedJobs = {
  grants: grantRetention,
  actions: actionRetention,
  receipts: receiptRetention,
  jobs: jobRetention,
  decisions: decisionRetention,
  connections: connectionAuditRetention,
};
const id = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const scope = z.union([
  z.tuple([z.literal('overview'), id]),
  z.tuple([
    z.enum([
      'archives',
      'approval-history',
      'approval-setup',
      'participant-github',
      'bindings',
      'checks',
      'final-reports',
      'request-content',
      'consents',
      'controls',
      'events',
      'usage',
      'team',
      'deliveries',
      'webhook-targets',
      'research',
      'qualification',
      'dispatch',
    ]),
    id,
  ]),
  z.tuple([
    z.enum(['grants', 'actions', 'receipts', 'jobs', 'decisions', 'connections']),
    id,
    id,
    id,
  ]),
  z.tuple([z.enum(['agent', 'profiles', 'keys']), id, id]),
  z.tuple([z.literal('recovery'), id]),
  z.tuple([z.literal('suppression-review'), id]),
  z.tuple([z.literal('dispatch'), z.literal('global')]),
]);

export class RetentionInputError extends Error {}

function invalid(): never {
  throw new RetentionInputError(
    'Usage: retention <collection> <scope IDs> [--apply <hold clearances>]. See docs/retention.md',
  );
}

async function ownerFor(sql: Database, account: string, agent: string) {
  const [row] = await sql<{ subject: string }[]>`SELECT a.subject FROM platform_accounts a
    JOIN platform_agents g ON g.owner=a.subject WHERE a.id=${account} AND g.id=${agent}`;
  if (!row) throw new RetentionInputError('Invalid account and agent scope');
  return row.subject;
}

export async function retentionCommand(sql: Database, argv: string[]) {
  const separator = argv.indexOf('--apply');
  const parsed = scope.safeParse(separator < 0 ? argv : argv.slice(0, separator));
  if (!parsed.success) return invalid();
  const args = parsed.data;
  await assertMigrationReady(sql, AbortSignal.timeout(10000));
  if (args[0] === 'suppression-review') {
    if (separator >= 0) return invalid();
    const counts = await suppressionReview(sql, args[1]);
    if (!counts) throw new RetentionInputError('Unknown account');
    return { applied: false, ...counts };
  }
  if (args[0] === 'overview') {
    if (separator >= 0) return invalid();
    const org = args[1];
    if (!(await sql`SELECT id FROM organizations WHERE id=${org}`).length)
      throw new RetentionInputError('Unknown workspace');
    // Preview each bounded collection independently. Never fan out an apply.
    const workspace: Record<string, unknown> = {};
    for (const [name, run] of Object.entries(workspaceJobs))
      workspace[name] = await run(sql, org, { mode: 'preview' });
    return { applied: false, workspace };
  }
  const options = (...required: string[]) => {
    if (separator < 0) return { mode: 'preview' as const };
    const flags = argv.slice(separator + 1);
    if (flags.length !== required.length || required.some((flag, i) => flags[i] !== flag))
      return invalid();
    return { mode: 'apply' as const, hold: false };
  };
  if (args[0] === 'recovery') return recoveryRetention(sql, args[1], options('--account-cleared'));
  if (args.length === 3) {
    const review = options('--agent-cleared');
    const run = { profiles: profileRetention, agent: agentAuditRetention, keys: keyRetention }[
      args[0]
    ];
    return run(sql, await ownerFor(sql, args[1], args[2]), args[2], review);
  }
  if (args.length === 4) {
    const [name, workspace, account, agent] = args;
    const review = options('--workspace-cleared', '--agent-cleared');
    return scopedJobs[name](sql, await ownerFor(sql, account, agent), agent, workspace, {
      ...review,
      workspaceHold: review.mode !== 'apply',
    });
  }
  const [name, workspace] = args;
  return workspaceJobs[name](
    sql,
    workspace,
    options(workspace === 'global' ? '--global-cleared' : '--workspace-cleared'),
  );
}
