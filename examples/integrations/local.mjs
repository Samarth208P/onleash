import process from 'node:process';
import console from 'node:console';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { integration } from '../../packages/sdk/dist/index.js';

const api = integration(process.env.ONLEASH_API);
const token = await api.exchangeLocal(process.env.ONLEASH_PAIR_CODE);
const file = join(homedir(), '.onleash-mcp-' + token.connection_id + '.env');
await writeFile(
  file,
  'ONLEASH_CONNECTION_ID=' +
    token.connection_id +
    '\nONLEASH_ACCESS_TOKEN=' +
    token.access_token +
    '\n',
  { mode: 0o600, flag: 'wx' },
);
console.log('Paired until', token.expires_at, 'using', file);
