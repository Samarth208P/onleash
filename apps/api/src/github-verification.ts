import { githubJson, withUserToken, type OauthClient } from '@leash/github';
import { isResearchResource } from '@leash/shared';
import { z } from 'zod';

type Verification = OauthClient & {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  installationId: number;
  appId: number;
};
const id = z.number().int().positive().safe();
const installation = z.object({
  id,
  app_id: id,
  target_id: id,
  target_type: z.enum(['User', 'Organization']),
  account: z.object({ id, login: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), type: z.string() }),
  suspended_at: z.null(),
  repository_selection: z.literal('selected'),
  permissions: z.object({ issues: z.string().optional() }),
});
const repo = z.object({
  id,
  full_name: z.string(),
  owner: z.object({ id }),
  archived: z.boolean(),
  disabled: z.boolean(),
  has_issues: z.boolean(),
  permissions: z
    .object({ pull: z.boolean(), push: z.boolean().optional(), admin: z.boolean().optional() })
    .optional(),
});
const membership = z.object({
  organization: z.object({ id }),
  role: z.literal('admin'),
  state: z.literal('active'),
});
const pageSchema = z.object({ total_count: z.number().int().min(0).max(1000) });
const item = z.object({ id });
const denied = () => new Error('GitHub verification failed');

export async function verifyGithubInstallation(input: Verification) {
  const options = { signal: AbortSignal.timeout(20000) };
  try {
    if (!/^[A-Za-z0-9_-]{43}$/.test(input.codeVerifier) || !input.code || !input.redirectUri)
      throw denied();
    return await withUserToken(input, input, options, async (token, user) => {
      const get = (path: string) =>
        githubJson<unknown>('https://api.github.com' + path, { token }, options);
      async function inventory(path: string, key: 'installations' | 'repositories') {
        const items = new Map<number, unknown>();
        let total: number | undefined;
        for (let page = 1; page <= 10; page++) {
          const data = await get(path + '?per_page=100&page=' + page);
          const { total_count } = pageSchema.parse(data);
          total ??= total_count;
          if (total !== total_count) throw denied();
          const rows = z
            .array(item.passthrough())
            .max(100)
            .parse(z.record(z.string(), z.unknown()).parse(data)[key]);
          for (const row of rows) {
            if (items.has(row.id)) throw denied();
            items.set(row.id, row);
          }
          if (items.size === total) return items;
          if (items.size > total || rows.length < 100) throw denied();
        }
        throw denied();
      }
      const installs = await inventory('/user/installations', 'installations');
      const verified = installation.parse(installs.get(input.installationId));
      const { account, permissions } = verified;
      if (
        verified.app_id !== input.appId ||
        account.id !== verified.target_id ||
        account.type !== verified.target_type
      )
        throw denied();
      if (verified.target_type === 'User') {
        if (account.id !== user.githubUserId) throw denied();
      } else {
        const member = membership.parse(
          await get('/user/memberships/orgs/' + encodeURIComponent(account.login)),
        );
        if (member.organization.id !== account.id) throw denied();
      }
      const sources = await inventory(
        '/user/installations/' + verified.id + '/repositories',
        'repositories',
      );
      const repositories = [];
      for (const row of sources.values()) {
        const r = repo.parse(row);
        if (
          r.archived ||
          r.disabled ||
          r.owner.id !== account.id ||
          !r.permissions?.pull ||
          !isResearchResource('github:' + r.full_name) ||
          r.full_name.split('/')[0]!.toLowerCase() !== account.login.toLowerCase()
        )
          continue;
        const canReadIssues =
          r.has_issues && (permissions.issues === 'read' || permissions.issues === 'write');
        const canComment =
          canReadIssues &&
          permissions.issues === 'write' &&
          (r.permissions.admin === true || r.permissions.push === true);
        repositories.push({ id: r.id, fullName: r.full_name, canReadIssues, canComment });
      }
      if (!repositories.length) throw denied();
      return {
        userId: user.githubUserId,
        accountId: account.id,
        accountType: verified.target_type,
        accountLogin: account.login,
        repositories,
      };
    });
  } catch {
    // Provider errors may include sensitive OAuth values or repository details.
    throw denied();
  }
}
