import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:https';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import next from 'next';

// WebKit requires TLS for Secure cookies even on loopback. Keep the test key in memory.
const gitOpenSSL = 'C:/Program Files/Git/usr/bin/openssl.exe';
const openssl = process.platform === 'win32' && existsSync(gitOpenSSL) ? gitOpenSSL : 'openssl';
const pem = execFileSync(
  openssl,
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    '-',
    '-out',
    '-',
  ],
  { stdio: ['ignore', 'pipe', 'ignore'] },
);
const hostname = '127.0.0.1';
const port = 3290;
const app = next({
  dev: false,
  dir: fileURLToPath(new URL('../', import.meta.url)),
  hostname,
  port,
});
await app.prepare();
createServer({ key: pem, cert: pem }, app.getRequestHandler()).listen(port, hostname);
