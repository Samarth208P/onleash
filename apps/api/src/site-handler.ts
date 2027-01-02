import { randomUUID, createHmac } from 'node:crypto';
import { request } from 'node:https';
import { bounded } from './adapters.js';
import { resolvePublicTarget } from './egress.js';
import { ApiError } from './errors.js';

export type Site = {
  id: string;
  org: string;
  origin: string;
  resources: string[];
  phase: string;
  verified_at: Date | null;
};
export function siteSignature(key: string, body: string) {
  return createHmac('sha256', key).update(body).digest('hex');
}
export type SiteSender = (site: Site, payload: Record<string, unknown>) => Promise<unknown>;
export async function siteRequest(
  site: Site & { signing_key: string },
  payload: Record<string, unknown>,
): Promise<unknown> {
  try {
    const { url, target } = await bounded(
      () => resolvePublicTarget(site.origin + '/api/onleash'),
      4000,
    );
    const body = JSON.stringify({
      ...payload,
      site: site.id,
      origin: site.origin,
      nonce: randomUUID(),
      time: Date.now(),
    });
    return await new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: target.address,
          family: target.family,
          servername: url.hostname,
          port: 443,
          path: url.pathname,
          method: 'POST',
          agent: false,
          headers: {
            Host: url.host,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            'Onleash-Signature': siteSignature(site.signing_key, body),
          },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.destroy();
            reject();
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > 65536) {
              res.destroy();
              reject();
            } else chunks.push(chunk);
          });
          res.on('error', reject);
          res.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString()));
            } catch {
              reject();
            }
          });
        },
      );
      const timer = setTimeout(() => req.destroy(new Error('Timeout')), 5000);
      req.on('close', () => clearTimeout(timer));
      req.on('error', reject);
      req.end(body);
    });
  } catch {
    throw new ApiError(
      502,
      'site_unavailable',
      'Check your HTTPS handler, signing key and resource mapping.',
    );
  }
}
