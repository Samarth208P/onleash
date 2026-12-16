import { wakeWorker } from '../../apps/api/dist/netlify.js';
export default async function handler() {
  await wakeWorker();
}
export const config = { schedule: '*/15 * * * *' };
