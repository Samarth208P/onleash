import { createHostedRuntime } from '../../packages/agent/dist/hosted.js';
const runtime = createHostedRuntime();
export default async function handler(request) {
  return runtime(request);
}
export const config = { path: ['/agents/*', '/runtime/health'] };
