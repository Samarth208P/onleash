import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { request } from 'node:https';
import { bounded } from './adapters.js';

const blockedV4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blockedV4.addSubnet(address, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  blockedV6.addSubnet(address, prefix, 'ipv6');
export function isPublicAddress(address: string) {
  return isIP(address) === 4
    ? !blockedV4.check(address, 'ipv4')
    : isIP(address) === 6 && globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
}
export async function resolvePublicTarget(rawUrl: string, resolve = lookup) {
  const url = new URL(rawUrl);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== '443') ||
    isIP(url.hostname.replace(/[[\]]/g, ''))
  )
    throw new Error('Only public HTTPS hostnames on port 443 are allowed');
  const addresses = await resolve(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address)))
    throw new Error('Non-public destination');
  return { url, target: addresses[0]! };
}
/** Pin the validated IP to the connection; preserve TLS SNI/Host. Never follow redirects. */
export async function postWebhook(
  rawUrl: string,
  body: string,
  deliveryId: string,
): Promise<number> {
  const { url, target } = await bounded(() => resolvePublicTarget(rawUrl), 5000);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: target.address,
        family: target.family,
        servername: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        agent: false,
        headers: {
          Host: url.host,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'onleash-Delivery-Id': deliveryId,
          'User-Agent': 'onleash/1',
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        response.destroy(); // Only the status is needed; never buffer an untrusted response body.
        clearTimeout(timer);
        resolve(status);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('Webhook timed out')), 10_000);
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.end(body);
  });
}
