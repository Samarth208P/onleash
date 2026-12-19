// All web POST routes are browser actions. External integrations use the API.
export function proxy(request: Request) {
  if (request.method !== 'POST') return;
  const host = request.headers.get('host');
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  const protocol = new URL(request.url).protocol;
  if (!host || origin !== protocol + '//' + host || (site && site !== 'same-origin'))
    return new Response('Invalid request origin', {
      status: 403,
      headers: { 'Cache-Control': 'no-store' },
    });
}
