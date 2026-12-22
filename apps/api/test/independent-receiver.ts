// Black-box trial. Deliberately imports no Onleash modules, schemas or SDK.
import { webcrypto, type JsonWebKey } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Object required');
  return value as Record<string, unknown>;
}
function decode(encoded: unknown) {
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > 262144)
    throw Error('Invalid size');
  const bytes = Buffer.from(encoded, 'base64url');
  if (bytes.toString('base64url') !== encoded) throw Error('Invalid encoding');
  return bytes;
}
function timestamp(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))
    throw Error('Invalid timestamp');
  return Date.parse(value);
}

export async function independentReceiver(
  trusted: JsonWebKey & { kid: string },
  organization: string,
  request: string,
  run: string,
) {
  if (!trusted.kid || trusted.d || trusted.alg !== 'EdDSA' || trusted.use !== 'sig')
    throw Error('Invalid public key');
  const key = await webcrypto.subtle.importKey('jwk', trusted, 'Ed25519', false, ['verify']);
  async function open(input: unknown) {
    const e = record(input);
    if (e.version !== '1' || e.algorithm !== 'Ed25519' || e.key_id !== trusted.kid)
      throw Error('Wrong key');
    const payload = decode(e.payload);
    const signed = Buffer.from(`leash.v1.Ed25519.${trusted.kid}.${e.payload}`);
    if (!(await webcrypto.subtle.verify('Ed25519', key, decode(e.signature), signed)))
      throw Error('Invalid signature');
    const message = record(JSON.parse(payload.toString('utf8')));
    if (
      message.version !== '1' ||
      message.organization_id !== organization ||
      message.request_id !== request
    )
      throw Error('Wrong audience');
    return message;
  }
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE evidence(delivery TEXT PRIMARY KEY, run TEXT UNIQUE NOT NULL) STRICT');
  const insert = db.prepare('INSERT INTO evidence VALUES (?,?) ON CONFLICT(delivery) DO NOTHING');
  const server = createServer(async (req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== '/hooks' ||
      req.headers['content-type'] !== 'application/json'
    ) {
      res.writeHead(400).end();
      return;
    }
    const id = req.headers['leash-delivery-id'];
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 600000) throw Error('Too large');
        chunks.push(chunk);
      }
      const delivery = await open(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      if (typeof id !== 'string' || !id || delivery.delivery_id !== id)
        throw Error('Wrong delivery');
      const result = await open(delivery.result);
      const now = Date.now();
      if (
        result.run_id !== run ||
        result.latest_run_id !== run ||
        timestamp(delivery.created_at) > now + 5000 ||
        timestamp(result.issued_at) > now + 5000 ||
        timestamp(result.expires_at) <= now ||
        timestamp(result.deadline) <= now
      )
        throw Error('Wrong run or time');
    } catch {
      res.writeHead(400).end();
      return;
    }
    try {
      const { changes } = insert.run(id, run);
      res.writeHead(changes ? 201 : 200).end();
    } catch {
      res.writeHead(503).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing listener');
  return {
    async send(_url: string, body: string, id: string) {
      const response = await fetch('http://127.0.0.1:' + address.port + '/hooks', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Leash-Delivery-Id': id },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      await response.arrayBuffer();
      return response.status;
    },
    effects: () => db.prepare('SELECT run FROM evidence').all().length,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
      db.close();
    },
  };
}
