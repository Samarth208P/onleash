import { readFile } from 'node:fs/promises';
import { createPrivateKey, sign } from 'node:crypto';
import process from 'node:process';
import { Buffer } from 'node:buffer';

// Setup diagnostic only; this is not the request-bound runtime/GitHub callback adapter.
const appId = process.env.GITHUB_APP_ID;
const slug = process.env.GITHUB_APP_SLUG;
const keyFile = process.env.GITHUB_APP_PRIVATE_KEY_FILE;
const repository = process.env.GITHUB_DEMO_REPOSITORY ?? 'Samarth208P/onleash';
if (!appId || !/^\d+$/.test(appId) || !slug || !keyFile || !/^[\w.-]+\/[\w.-]+$/.test(repository)) {
  throw new Error(
    'Set GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY_FILE and a valid GITHUB_DEMO_REPOSITORY',
  );
}
const [owner, repo] = repository.split('/');
const privateKey = createPrivateKey(await readFile(keyFile));
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: appId, iat: now - 60, exp: now + 300 })}`;
const jwt = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), privateKey).toString('base64url')}`;

async function request(path, token, body) {
  const response = await globalThis.fetch(`https://api.github.com${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2026-03-10',
      'User-Agent': 'onleash-setup-check',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: globalThis.AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`GitHub setup check failed with HTTP ${response.status}`);
  return response.json();
}

try {
  const app = await request('/app', jwt);
  if (
    String(app.id) !== appId ||
    app.slug !== slug ||
    app.owner.login.toLowerCase() !== owner.toLowerCase()
  )
    throw new Error('GitHub App identity/owner mismatch');
  if (
    Object.entries(app.permissions).some(
      ([name, value]) => !['contents', 'metadata'].includes(name) || value !== 'read',
    )
  )
    throw new Error('GitHub App must have only Contents/Metadata read permissions');
  if (app.permissions.contents !== 'read' || app.permissions.metadata !== 'read')
    throw new Error('Required read-only repository permissions are missing');
  const installation = await request(`/repos/${owner}/${repo}/installation`, jwt);
  if (installation.repository_selection !== 'selected' || installation.suspended_at)
    throw new Error('Use an active installation limited to selected repositories');
  // Explicitly narrow this short-lived token, even if the installation later gains other repos.
  const credentials = await request(`/app/installations/${installation.id}/access_tokens`, jwt, {
    repositories: [repo],
    permissions: { contents: 'read', metadata: 'read' },
  });
  const repositories = await request('/installation/repositories', credentials.token);
  if (
    repositories.repositories.length !== 1 ||
    repositories.repositories[0].full_name.toLowerCase() !== repository.toLowerCase()
  )
    throw new Error('Installation token repository scope mismatch');
  await request(`/repos/${owner}/${repo}/readme`, credentials.token);
  // Neither key, JWT, installation token nor README content is printed or written.
  process.stdout.write(
    `${JSON.stringify({ app_id: app.id, slug: app.slug, owner: app.owner.login, installation_id: installation.id, repository, permissions: credentials.permissions, token_expires_at: credentials.expires_at, repository_read: 'verified', secrets_printed: false }, null, 2)}\n`,
  );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'GitHub setup check failed'}\n`);
  process.exitCode = 1;
}
