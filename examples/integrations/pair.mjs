import process from 'node:process';
import console from 'node:console';
import { setTimeout, clearTimeout } from 'node:timers';
import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { integration } from '../../packages/sdk/dist/index.js';

const { ONLEASH_API, ONLEASH_API_KEY, ONLEASH_WEB, ONLEASH_EVENT_ID, ONLEASH_ROLE } = process.env;
const client = integration(ONLEASH_API, ONLEASH_API_KEY);
const loopback = 'http://127.0.0.1:8744';
const session = await client.pair(
  ONLEASH_WEB,
  ONLEASH_EVENT_ID,
  ONLEASH_ROLE,
  loopback + '/callback',
);
const server = createServer(async (req, res) => {
  if (
    req.method !== 'GET' ||
    req.headers.host !== '127.0.0.1:8744' ||
    !req.url.startsWith('/callback?')
  ) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  let token;
  try {
    token = await session.finish(loopback + req.url);
  } catch {
    res.writeHead(400).end('Invalid or expired callback.');
    return;
  }
  try {
    const file = join(homedir(), '.onleash-' + token.connection_id + '.env');
    await writeFile(
      file,
      'ONLEASH_CONNECTION_ID=' +
        token.connection_id +
        '\nONLEASH_ACCESS_TOKEN=' +
        token.access_token +
        '\n',
      { mode: 0o600, flag: 'wx' },
    );
    console.error('Paired until', token.expires_at, 'using', file);
    res.end('Paired. You can close this window.');
  } catch {
    res.writeHead(500).end('Could not save credentials. Check the local file and pair again.');
  } finally {
    server.close();
  }
});
const timeout = setTimeout(
  () => server.close(),
  Math.max(1, Date.parse(session.expires_at) - Date.now()),
);
server.once('close', () => clearTimeout(timeout));
server.listen(8744, '127.0.0.1', () =>
  console.error('Review the app, repository, permissions, call limit and expiry at', session.url),
);
