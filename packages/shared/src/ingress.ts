import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const sourceHeader = 'x-onleash-rate-source';
export const edgeHeader = 'x-vercel-forwarded-for';

// Only for rate limits. A source never establishes identity, authorization or session ownership.
export function vercelIngress(env = process.env) {
  const secret = env.LEASH_WEB_INGRESS_SECRET;
  if (!secret) return undefined;
  if (env.VERCEL !== '1' || !/^[0-9a-f]{64}$/.test(secret))
    throw Error('Expected a dedicated 32-byte hex ingress secret on Vercel');

  const mac = (value: string) => createHmac('sha256', secret).update(value).digest('base64url');
  function source(ip: string | null | undefined) {
    if (!ip || ip.includes('%')) return undefined;
    const family = isIP(ip);
    if (!family) return undefined;
    // Edge services can serialize the same IPv6 address with different zero compression.
    const address = family === 6 ? new URL('http://[' + ip + ']').hostname.slice(1, -1) : ip;
    return mac('source:v1:' + address);
  }
  function sign(method: string, path: string, payload: string) {
    return mac(JSON.stringify(['relay:v1', method, path.split('?')[0], payload]));
  }
  return {
    forward(ip: string | null, method: string, path: string) {
      const id = source(ip);
      if (!id) throw Error('Missing trusted request source');
      const payload = Date.now() + '.' + id;
      return { [sourceHeader]: payload + '.' + sign(method, path, payload) };
    },
    resolve(edge: string | undefined, proof: string | undefined, method: string, path: string) {
      const match = proof && /^(\d{13})\.([\w-]{43})\.([\w-]{43})$/.exec(proof);
      if (match && Math.abs(Date.now() - Number(match[1])) <= 30000) {
        const expected = sign(method, path, match[1] + '.' + match[2]);
        if (timingSafeEqual(Buffer.from(expected), Buffer.from(match[3]!))) return match[2];
      }
      // Invalid relay headers consume the direct caller's allowance.
      return source(edge);
    },
  };
}
