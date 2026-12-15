import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import Fastify from 'fastify';
import { keccak256, toHex } from 'viem';

// One local A2A 0.3 synchronous skill. No shell/tool execution or user-controlled file paths.
export async function startLocalAgent(requestId) {
  const dir = await mkdtemp(join(tmpdir(), 'leash-local-tls-'));
  let app;
  try {
    const bundled = join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/usr/bin/openssl.exe');
    const openssl = process.platform === 'win32' && existsSync(bundled) ? bundled : 'openssl';
    const keyPath = join(dir, 'key.pem'),
      certPath = join(dir, 'cert.pem');
    execFileSync(
      openssl,
      [
        'req',
        '-x509',
        '-nodes',
        '-newkey',
        'rsa:2048',
        '-days',
        '1',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-keyout',
        keyPath,
        '-out',
        certPath,
      ],
      { stdio: 'ignore', windowsHide: true, timeout: 15000 },
    );
    const cert = await readFile(certPath);
    app = Fastify({
      https: { key: await readFile(keyPath), cert },
      bodyLimit: 4096,
      requestTimeout: 5000,
      logger: false,
    });
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    // Only these two public project files can enter the report.
    const manifest = JSON.parse(
      await readFile(new URL('../../../package.json', import.meta.url), 'utf8'),
    );
    const readme = (await readFile(new URL('../../../README.md', import.meta.url), 'utf8')).replace(
      /\r\n/g,
      '\n',
    );
    const report = {
      test_id: 'repo-summary-v1',
      source: 'local checkout',
      repository: 'Samarth208P/onleash',
      name: manifest.name,
      title: readme.split('\n')[0].replace(/^# /, ''),
      description: readme.split('\n').find((line, i) => i > 0 && line.trim()),
      package_manager: manifest.packageManager,
      commands: ['build', 'test'].filter((k) => typeof manifest.scripts[k] === 'string'),
      source_hash: keccak256(toHex(readme)),
    };
    let endpoint;
    const card = () => ({
      protocolVersion: '0.3.0',
      name: 'onleash local research agent',
      description: 'Summarizes two public files from the fixed checkout.',
      url: endpoint,
      preferredTransport: 'JSONRPC',
      version: '1',
      capabilities: { streaming: false },
      defaultInputModes: ['text/plain'],
      defaultOutputModes: ['application/json'],
      skills: [
        {
          id: 'repo-summary-v1',
          name: 'Repository summary',
          description: 'Return the checkout summary',
          tags: ['research'],
        },
      ],
    });
    app.get('/.well-known/agent-card.json', async () => card());
    app.post('/a2a', async (req) => {
      const { jsonrpc, id, method, params } = req.body ?? {};
      const error = (code, message) => ({
        jsonrpc: '2.0',
        id: id ?? null,
        error: { code, message },
      });
      if (jsonrpc !== '2.0' || typeof id !== 'string') return error(-32600, 'Invalid request');
      if (method === 'tasks/get' || method === 'tasks/cancel')
        return error(-32001, 'Task not found');
      if (method !== 'message/send') return error(-32601, 'Method not found');
      const m = params?.message;
      if (
        m?.role !== 'user' ||
        m?.kind !== 'message' ||
        m?.parts?.length !== 1 ||
        m.parts[0]?.kind !== 'text' ||
        m.parts[0].text !== 'repo-summary-v1' ||
        typeof m.messageId !== 'string' ||
        m.messageId.length > 128
      )
        return error(-32602, 'Unsupported input');
      const signed = { requestId, challenge: m.messageId, report };
      return {
        jsonrpc: '2.0',
        id,
        result: {
          kind: 'message',
          role: 'agent',
          messageId: randomUUID(),
          parts: [
            {
              kind: 'data',
              data: {
                ...signed,
                signature: sign(null, Buffer.from(JSON.stringify(signed)), privateKey).toString(
                  'base64url',
                ),
              },
            },
          ],
        },
      };
    });
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    endpoint = origin + '/a2a';
    const call = (url, body) =>
      new Promise((resolve, reject) => {
        const r = request(
          url,
          {
            ca: cert,
            rejectUnauthorized: true,
            agent: false,
            method: body ? 'POST' : 'GET',
            headers: body ? { 'content-type': 'application/json' } : {},
          },
          (response) => {
            let buf = '';
            response.setEncoding('utf8');
            response.on('error', reject);
            response.on('data', (chunk) => {
              buf += chunk;
              if (buf.length > 32768) response.destroy(new Error('Response too large'));
            });
            response.on('end', () => {
              try {
                assert.equal(response.statusCode, 200);
                resolve(JSON.parse(buf));
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        r.setTimeout(5000, () => r.destroy(new Error('Local agent timeout')));
        r.on('error', reject);
        r.end(body ? JSON.stringify(body) : undefined);
      });
    return {
      endpoint,
      publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      close: () => app.close(),
      async observe(discovered) {
        // Only the exact local provisioned destination may be contacted by this demonstration.
        assert.equal(discovered, endpoint);
        const card = await call(origin + '/.well-known/agent-card.json');
        assert.equal(card.url, discovered);
        assert.equal(card.protocolVersion, '0.3.0');
        const nonce = randomUUID();
        const { result, id } = await call(discovered, {
          jsonrpc: '2.0',
          id: nonce,
          method: 'message/send',
          params: {
            message: {
              kind: 'message',
              role: 'user',
              messageId: nonce,
              parts: [{ kind: 'text', text: 'repo-summary-v1' }],
            },
          },
        });
        assert.equal(id, nonce);
        const { signature, ...signed } = result.parts[0].data;
        assert.equal(signed.requestId, requestId);
        assert.equal(signed.challenge, nonce);
        assert.ok(
          verify(
            null,
            Buffer.from(JSON.stringify(signed)),
            publicKey,
            Buffer.from(signature, 'base64url'),
          ),
        );
        assert.equal(signed.report.name, 'leash');
        assert.equal(signed.report.title, 'onleash');
        assert.deepEqual(signed.report.commands, ['build', 'test']);
        return { report: signed.report, digest: keccak256(toHex(JSON.stringify(signed.report))) };
      },
    };
  } catch (error) {
    await app?.close();
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
