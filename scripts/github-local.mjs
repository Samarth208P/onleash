/* global fetch, AbortSignal, URL, setTimeout */
import { createServer } from 'node:http';
import { randomBytes, sign } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import process from 'node:process';

const owner = process.argv[2];
if (!/^[a-z0-9-]{1,39}$/i.test(owner ?? ''))
  throw Error('Provide the personal GitHub login owning the private onleash-local-fixture repo.');
const fixture = owner + '/onleash-local-fixture';
const base = 'http://127.0.0.1:3199';
const state = randomBytes(32).toString('hex');
const file = '.leash/github-local.json';
const env = '.env.github-local';
mkdirSync('.leash', { recursive: true, mode: 0o700 });
const save = (path, data) => writeFileSync(path, data, { flag: 'wx', mode: 0o600 });
const manifest = {
  name: 'Onleash Local ' + randomBytes(5).toString('hex'),
  url: 'http://localhost:3000',
  redirect_url: base + '/registered',
  callback_urls: ['http://localhost:3000/auth/github/callback'],
  setup_url: base + '/installed',
  public: false,
  default_permissions: { issues: 'write' },
  default_events: [],
};
async function api(path, token, body) {
  const r = await fetch('https://api.github.com' + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) throw Error('GitHub request failed');
  return r.json();
}
function jwt(app) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const data =
    encode({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    encode({ iss: String(app.id), iat: now - 60, exp: now + 300 });
  return data + '.' + sign('RSA-SHA256', Buffer.from(data), app.pem).toString('base64url');
}
async function verify(app) {
  const token = jwt(app);
  const list = await api('/app/installations', token);
  if (
    list.length !== 1 ||
    list[0].repository_selection !== 'selected' ||
    list[0].account.login !== owner
  )
    throw Error('Select only the fixture');
  const id = list[0].id;
  const scoped = await api('/app/installations/' + id + '/access_tokens', token, {
    permissions: { issues: 'read' },
  });
  const repos = await api('/installation/repositories', scoped.token);
  if (
    repos.total_count !== 1 ||
    repos.repositories[0].full_name !== fixture ||
    !repos.repositories[0].private
  )
    throw Error('Wrong scope');
  const issue = await api('/repos/' + fixture + '/issues/1', scoped.token);
  if (issue.number !== 1 || issue.pull_request) throw Error('Wrong issue');
  return id;
}
function configure(app, installation) {
  if (existsSync(env)) return;
  const orgFile = '.leash/fixture-org.json';
  if (!existsSync(orgFile)) {
    const result = execFileSync(
      'docker',
      [
        'compose',
        '-p',
        'onleash-owner',
        '-f',
        'compose.yaml',
        '-f',
        'compose.local.yaml',
        'exec',
        '-T',
        'api',
        'sh',
        '-ec',
        'export DATABASE_URL="postgres://onleash_runtime:$(cat /keys/db)@postgres:5432/leash"; exec node apps/api/dist/cli.js organization LocalFixture',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    save(orgFile, result);
  }
  const org = JSON.parse(readFileSync(orgFile, 'utf8'));
  if (!/^[a-f0-9-]{36}$/.test(org.organization_id)) throw Error('Invalid fixture organization');
  save(
    env,
    [
      'GITHUB_LOGIN_CLIENT_ID=' + app.client_id,
      'GITHUB_LOGIN_CLIENT_SECRET=' + app.client_secret,
      'ONLEASH_ACTIONS_ENABLED=true',
      'ONLEASH_GITHUB_APP_ID=' + app.id,
      'ONLEASH_GITHUB_INSTALLATION_ID=' + installation,
      'ONLEASH_GITHUB_ORGANIZATION_ID=' + org.organization_id,
      "ONLEASH_GITHUB_PRIVATE_KEY='" + app.pem.replaceAll('\n', '\\n') + "'",
      '',
    ].join('\n'),
  );
}
let registering = false;
if (process.argv[3] === '--check') {
  const app = JSON.parse(readFileSync(file, 'utf8'));
  if (app.owner !== owner) throw Error('Wrong owner');
  const installation = await verify(app);
  if (
    !readFileSync(env, 'utf8')
      .split(/\r?\n/)
      .includes('ONLEASH_GITHUB_INSTALLATION_ID=' + installation)
  )
    throw Error('Unexpected installation');
  process.stdout.write('Verified one private repository and issue #1.\n');
  process.exit(0);
}
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; form-action https://github.com; frame-ancestors 'none'",
  );
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.headers.host !== '127.0.0.1:3199' || req.method !== 'GET')
    return res.writeHead(403).end();
  const u = new URL(req.url, base);
  try {
    if (u.pathname === '/registered') {
      const code = u.searchParams.get('code');
      if (registering || existsSync(file) || u.searchParams.get('state') !== state || !code)
        return res.writeHead(403).end();
      registering = true;
      try {
        const app = await api(
          '/app-manifests/' + encodeURIComponent(code) + '/conversions',
          null,
          {},
        );
        if (app.owner.login !== owner || !app.pem || !app.client_secret || !app.client_id)
          throw Error('Wrong GitHub owner');
        save(
          file,
          JSON.stringify({
            id: app.id,
            slug: app.slug,
            owner,
            client_id: app.client_id,
            client_secret: app.client_secret,
            pem: app.pem,
          }),
        );
      } finally {
        registering = false;
      }
      return res.writeHead(303, { Location: '/' }).end();
    }
    if (!['/', '/installed'].includes(u.pathname)) return res.writeHead(404).end();
    if (!existsSync(file)) {
      return res.end(
        '<h1>Onleash local fixture</h1><p>Register a private GitHub App as ' +
          owner +
          '. Grant Issues access only on ' +
          fixture +
          '.</p><form method="post" action="https://github.com/settings/apps/new?state=' +
          state +
          '"><input type="hidden" name="manifest" value="' +
          JSON.stringify(manifest).replaceAll('"', '&quot;') +
          '"><button>Register private test app</button></form>',
      );
    }
    const app = JSON.parse(readFileSync(file, 'utf8'));
    if (app.owner !== owner) throw Error('Wrong account');
    if (u.pathname === '/')
      return res.end(
        '<p>Choose Only select repositories and select ' +
          fixture +
          ' only.</p><a href="https://github.com/apps/' +
          encodeURIComponent(app.slug) +
          '/installations/new">Install test app</a> or <a href="/installed">verify installation</a>',
      );
    configure(app, await verify(app));
    res.end(
      'Private fixture and issue verified. Local configuration saved. You can close this window.',
    );
    server.close();
  } catch {
    res
      .writeHead(409)
      .end(
        'Setup incomplete. Check the GitHub account, selected repository and running local stack. <a href="/">Retry setup</a>',
      );
  }
});
server.listen(3199, '127.0.0.1', () =>
  process.stdout.write('Open ' + base + ' within 30 minutes.\n'),
);
setTimeout(() => server.close(), 1800000).unref();
