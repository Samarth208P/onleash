import { handleRequest } from '../../apps/api/dist/netlify.js';
export default async function handler(request, context) {
  return handleRequest(request, context.ip);
}
export const config = { path: ['/health', '/ready', '/.well-known/leash-keys', '/v1/*'] };
