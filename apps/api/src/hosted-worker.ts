import { randomUUID } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import type { FastifyInstance } from 'fastify';
import type { PlatformRuntime } from './services/platform-runtime.js';

export function shouldWakeWorker(method: string, route: string, status: number) {
  if (method !== 'POST' || status < 200 || status >= 300) return false;
  return status === 202 || /\/(approve|decision|consent|refresh)$/.test(route);
}

export function registerHostedWorker(app: FastifyInstance, runtime?: PlatformRuntime) {
  const origin = process.env.ONLEASH_WORKER_ORIGIN;
  if (!origin) return;
  const secret = process.env.LEASH_WORKER_SECRET;
  if (
    !runtime ||
    !secret ||
    secret.length < 32 ||
    process.env.LEASH_EXTERNAL_WORKER !== 'true' ||
    new URL(origin).origin !== origin ||
    !origin.startsWith('https://')
  )
    throw Error('Invalid external worker configuration');

  async function invoke(path: 'ready' | 'drain') {
    const result = await fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret },
      redirect: 'error',
      signal: AbortSignal.timeout(path === 'ready' ? 15000 : 100000),
    });
    return result.status;
  }

  // Check the runtime signing handshake and API-to-worker authentication without claiming work.
  let probe: Promise<boolean> | undefined;
  let expires = 0;
  app.addHook('onRequest', async (request, reply) => {
    if (request.routeOptions.url !== '/ready') return;
    if (!probe || Date.now() >= expires) {
      expires = Date.now() + 60000;
      probe = Promise.all([
        invoke('ready'),
        runtime.provision(randomUUID(), AbortSignal.timeout(15000)),
      ])
        .then(([status]) => status === 204)
        .catch(() => false);
    }
    if (!(await probe)) return reply.code(503).send({ status: 'unavailable' });
  });

  // These responses follow committed transactions. Never retry a provider write here.
  app.addHook('onSend', async (request, reply, payload) => {
    if (shouldWakeWorker(request.method, request.routeOptions.url ?? '', reply.statusCode)) {
      waitUntil(
        (async () => {
          for (let attempt = 0; attempt < 3; attempt++) {
            const status = await invoke('drain').catch(() => 0);
            if (status === 204) return;
            if (status !== 409) break;
            await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
          }
          app.log.warn('Worker wake failed');
        })(),
      );
    }
    return payload;
  });
}
