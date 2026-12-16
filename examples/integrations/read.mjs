import process from 'node:process';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { integration, OnleashError } from '../../packages/sdk/dist/index.js';
const { ONLEASH_API, ONLEASH_API_KEY, ONLEASH_CONNECTION_ID, ONLEASH_ACCESS_TOKEN } = process.env;
const client = integration(ONLEASH_API, ONLEASH_API_KEY).connect({
  connection_id: ONLEASH_CONNECTION_ID,
  access_token: ONLEASH_ACCESS_TOKEN,
});
const read = () => client.propose({ action: 'github:repo', repo: process.argv[2] }, randomUUID());
let action = await read();
for (let i = 0; i < 30 && ['approved', 'running'].includes(action.state); i++) {
  await sleep(2000);
  action = await client.status(action.id);
}
console.log(action.state, action.receipt?.url);
if (action.state !== 'verified' || !action.receipt) throw Error('Repository read was not verified');
if (process.argv[3] === '--revoke') {
  await client.revoke();
  try {
    await read();
    throw Error('Revoked token accepted');
  } catch (error) {
    if (!(error instanceof OnleashError) || error.status !== 403) throw error;
    console.log('Revoked token denied');
  }
}
