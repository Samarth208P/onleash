import { edgeHeader, vercelIngress } from '@leash/shared/ingress';
import { headers } from 'next/headers';

type ApiRequest = {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string | null;
  signal: AbortSignal;
};

// Server-side requests to the configured API only. Never forward caller-provided headers.
export async function apiFetch(path: string, request: ApiRequest) {
  const origin = process.env.LEASH_API_URL || 'http://127.0.0.1:3002';
  const ingress = vercelIngress();
  if (ingress) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin)
      throw Error('The source relay requires a canonical HTTPS API origin');
  }
  const proof = ingress?.forward((await headers()).get(edgeHeader), request.method, path);
  return fetch(origin + path, {
    ...request,
    cache: 'no-store',
    redirect: 'error',
    headers: { ...request.headers, ...proof },
  });
}
