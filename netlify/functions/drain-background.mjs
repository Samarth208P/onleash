import { drainQueues } from '../../apps/api/dist/netlify.js';
export default async function handler(request) {
  await drainQueues(request);
}
export const config = { background: true };
