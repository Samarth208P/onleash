/** Operator-only Sepolia signer. No broadcast methods, wallet files, or general signing API. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile, open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL, URL } from 'node:url';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { setTimeout, clearTimeout } from 'node:timers';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import { addressSchema } from '../packages/shared/dist/index.js';
import {
  ONLEASH_SEPOLIA,
  META_TX_TYPED_DATA_TYPES_AS_SIGNED,
} from '../packages/identity/dist/index.js';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { z } = require('zod');
const { getAddress, hashTypedData, keccak256, toHex, zeroAddress } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const chainId = 11155111;
const roles = [
  'operator',
  'issuer',
  'recordWriter',
  'executor',
  'broadcaster',
  'recovery',
  'receiptOrganizer',
];
const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const word = z.string().regex(/^0x[0-9a-f]{64}$/);
const bytes = z
  .string()
  .regex(/^0x(?:[0-9a-fA-F]{2})*$/)
  .max(100000);
const address = addressSchema
  .transform((value) => getAddress(value))
  .refine((v) => v !== ONLEASH_SEPOLIA.owner);
const decimal = z.string().regex(/^(0|[1-9][0-9]{0,77})$/);
const timestamp = z.string().datetime();
const entrySchema = z
  .object({
    kind: z.enum(['transaction', 'typed_data']),
    digest: word,
    signer: address,
    approved_at: timestamp,
    expires_at: timestamp,
  })
  .strict();
const manifestSchema = z
  .object({
    version: z.literal(1),
    request_id: uuid,
    chain_id: z.literal(chainId),
    governed_account: address,
    policy_digest: word,
    publication_digest: word,
    expires_at: timestamp,
    rpc_url: z.string().url(),
    roles: z.partialRecord(z.enum(roles), address),
    targets: z.array(address).min(1).max(12),
    max_gas: decimal,
    max_fee_per_gas_wei: decimal,
    total_transaction_budget_wei: decimal,
    approvals: z.array(entrySchema).max(64),
  })
  .strict();

export function validateWalletManifest(raw, now = Date.now()) {
  const m = manifestSchema.parse(raw);
  const values = Object.values(m.roles);
  const url = new URL(m.rpc_url);
  if (
    !values.length ||
    values.includes(m.governed_account) ||
    new Set(values).size !== values.length ||
    Date.parse(m.expires_at) <= now ||
    Date.parse(m.expires_at) > now + 30 * 60000 ||
    BigInt(m.max_gas) <= 0n ||
    BigInt(m.max_gas) > 100000000n ||
    BigInt(m.max_fee_per_gas_wei) <= 0n ||
    BigInt(m.max_fee_per_gas_wei) > 2000000000n ||
    BigInt(m.total_transaction_budget_wei) <= 0n ||
    BigInt(m.total_transaction_budget_wei) > 200000000000000000n ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw new Error('Invalid wallet capability manifest');
  return m;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return typeof value === 'bigint' ? value.toString() : value;
}
const json = (value) => JSON.stringify(canonical(value));
const manifestHash = (m) => keccak256(toHex(json({ ...m, approvals: [] })));
const deny = () => {
  throw new Error('Wallet capability denied');
};
const quantity = (value) => {
  if (
    typeof value !== 'string' ||
    !/^(?:0x[0-9a-fA-F]+|0|[1-9][0-9]*)$/.test(value) ||
    value.length > 80
  )
    return deny();
  return BigInt(value);
};
function signerRole(manifest, from) {
  const signer = getAddress(from);
  const role = Object.keys(manifest.roles).find((name) => manifest.roles[name] === signer);
  if (!role) return deny();
  return { signer, role };
}
const targetAllowed = (m, target) => m.targets.includes(getAddress(target));

/** Normalize all transaction fields; reject delegation, contract creation and unknown fields. */
export function transactionProposal(m, raw) {
  const tx = z
    .object({
      from: z.string(),
      to: z.string(),
      chainId: z.string(),
      nonce: z.string(),
      gas: z.string(),
      value: z.string().optional(),
      data: bytes.optional(),
      gasPrice: z.string().optional(),
      maxFeePerGas: z.string().optional(),
      maxPriorityFeePerGas: z.string().optional(),
      type: z.string().optional(),
      accessList: z.array(z.never()).max(0).optional(),
    })
    .strict()
    .parse(raw);
  const { signer, role } = signerRole(m, tx.from);
  const fee = quantity(tx.maxFeePerGas ?? tx.gasPrice);
  const gas = quantity(tx.gas),
    nonce = quantity(tx.nonce);
  const type = tx.maxFeePerGas === undefined ? 'legacy' : 'eip1559';
  if (
    quantity(tx.chainId) !== BigInt(chainId) ||
    quantity(tx.value ?? '0x0') !== 0n ||
    !targetAllowed(m, tx.to) ||
    gas <= 0n ||
    gas > BigInt(m.max_gas) ||
    fee <= 0n ||
    fee > BigInt(m.max_fee_per_gas_wei) ||
    nonce > BigInt(Number.MAX_SAFE_INTEGER) ||
    (type === 'legacy' &&
      (tx.maxPriorityFeePerGas !== undefined ||
        (tx.type !== undefined && quantity(tx.type) !== 0n))) ||
    (type === 'eip1559' &&
      (tx.gasPrice !== undefined ||
        tx.maxPriorityFeePerGas === undefined ||
        quantity(tx.maxPriorityFeePerGas) > fee ||
        (tx.type !== undefined && quantity(tx.type) !== 2n)))
  )
    return deny();
  const transaction = {
    chainId,
    type,
    nonce: Number(nonce),
    to: getAddress(tx.to),
    value: 0n,
    data: (tx.data ?? '0x').toLowerCase(),
    gas,
    ...(type === 'legacy'
      ? { gasPrice: fee }
      : { maxFeePerGas: fee, maxPriorityFeePerGas: quantity(tx.maxPriorityFeePerGas) }),
  };
  const publicFields = {
    kind: 'transaction',
    request_id: m.request_id,
    role,
    signer,
    transaction: canonical(transaction),
  };
  return {
    ...publicFields,
    digest: keccak256(toHex(json(publicFields))),
    transaction,
    cost: gas * fee,
  };
}

/** Exact SDK type set plus bounded request-account/domain/signer checks precede human digest approval. */
export function typedDataProposal(m, from, raw, now = Date.now()) {
  const { signer, role } = signerRole(m, from);
  if (!['operator', 'executor'].includes(role)) return deny();
  const typed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (
    !typed ||
    Object.keys(typed).some((k) => !['types', 'domain', 'primaryType', 'message'].includes(k)) ||
    !isDeepStrictEqual(typed.types, META_TX_TYPED_DATA_TYPES_AS_SIGNED) ||
    typed.primaryType !== 'MetaTransaction'
  )
    return deny();
  const d = typed.domain,
    p = typed.message?.params,
    tx = typed.message?.txRecord?.params,
    payment = typed.message?.txRecord?.payment;
  if (
    !d ||
    !p ||
    !tx ||
    !payment ||
    Object.keys(d).sort().join(',') !== 'chainId,name,verifyingContract,version' ||
    d.name !== 'Bloxchain' ||
    !['1.0.0', '1.1.0'].includes(d.version) ||
    BigInt(d.chainId) !== BigInt(chainId) ||
    getAddress(d.verifyingContract) !== m.governed_account ||
    BigInt(p.chainId) !== BigInt(chainId) ||
    getAddress(p.handlerContract) !== m.governed_account ||
    getAddress(p.signer) !== signer ||
    getAddress(tx.requester) !== signer ||
    !targetAllowed(m, tx.target) ||
    BigInt(tx.value) !== 0n ||
    BigInt(tx.gasLimit) <= 0n ||
    BigInt(tx.gasLimit) > BigInt(m.max_gas) ||
    BigInt(p.action) !== 3n ||
    BigInt(p.maxGasPrice) <= 0n ||
    BigInt(p.maxGasPrice) > BigInt(m.max_fee_per_gas_wei) ||
    BigInt(p.deadline) <= BigInt(Math.floor(now / 1000)) ||
    BigInt(p.deadline) > BigInt(Math.floor(now / 1000) + 300) ||
    getAddress(payment.recipient) !== zeroAddress ||
    BigInt(payment.nativeTokenAmount) !== 0n ||
    getAddress(payment.erc20TokenAddress) !== zeroAddress ||
    BigInt(payment.erc20TokenAmount) !== 0n
  )
    return deny();
  const digest = hashTypedData(typed).toLowerCase();
  return { kind: 'typed_data', request_id: m.request_id, role, signer, digest, typed_data: typed };
}

/** All keys arrive once through a private pipe. Parent administrator and unselected roles are forbidden. */
export function operationalAccounts(manifest, raw) {
  const input = z
    .object({ keys: z.partialRecord(z.enum(roles), z.string().regex(/^0x[0-9a-fA-F]{64}$/)) })
    .strict()
    .parse(raw);
  if (Object.keys(input.keys).sort().join(',') !== Object.keys(manifest.roles).sort().join(','))
    return deny();
  return new Map(
    Object.entries(input.keys).map(([role, key]) => {
      const account = privateKeyToAccount(key);
      if (account.address !== manifest.roles[role] || account.address === ONLEASH_SEPOLIA.owner)
        return deny();
      return [account.address, account];
    }),
  );
}

/** Recompute what the reviewer saw before allowing an exact pending request. Never reads keys. */
export function approveWalletProposal(manifest, captured, now = Date.now()) {
  const m = validateWalletManifest(manifest, now);
  const observed = Date.parse(captured.observed_at);
  if (
    captured.request_id !== m.request_id ||
    captured.signature_created !== false ||
    !Number.isFinite(observed) ||
    observed > now ||
    now - observed > 90000
  )
    return deny();
  let p;
  if (captured.kind === 'transaction') {
    const tx = captured.transaction;
    p = transactionProposal(m, {
      ...tx,
      from: captured.signer,
      chainId: String(tx.chainId),
      nonce: String(tx.nonce),
      type: tx.type === 'legacy' ? '0x0' : tx.type === 'eip1559' ? '0x2' : 'invalid',
    });
  } else if (captured.kind === 'typed_data') {
    p = typedDataProposal(m, captured.signer, captured.typed_data, now);
  } else return deny();
  if (captured.digest !== p.digest || captured.role !== p.role || captured.signer !== p.signer)
    return deny();
  const expires = Math.min(
    now + 120000,
    Date.parse(m.expires_at),
    p.kind === 'typed_data' ? Number(p.typed_data.message.params.deadline) * 1000 : Infinity,
  );
  if (expires <= now) return deny();
  const entry = {
    kind: p.kind,
    digest: p.digest,
    signer: p.signer,
    approved_at: new Date(now).toISOString(),
    expires_at: new Date(expires).toISOString(),
  };
  const approvals = m.approvals.filter(
    (e) => !(e.kind === entry.kind && e.digest === entry.digest && e.signer === entry.signer),
  );
  return validateWalletManifest({ ...m, approvals: [...approvals, entry] }, now);
}

const reservationSchema = z
  .object({
    digest: word,
    signer: address,
    nonce: z.number().int().safe().nonnegative(),
    cost: decimal,
  })
  .strict();
/** Public reservation ledger: record budget/nonce BEFORE key use, and refuse concurrent sessions. */
export async function openWalletJournal(
  manifest,
  directory = resolve(homedir(), '.leash', 'wallet-journals'),
) {
  const hash = manifestHash(manifest);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = resolve(directory, hash.slice(2) + '.json');
  const locks = [];
  let entries = [];
  let closed = false;
  const close = async () => {
    if (!closed) {
      closed = true;
      for (const { file, path } of locks) {
        await file.close();
        await unlink(path);
      }
    }
  };
  try {
    // Address locks also prevent two separately approved manifests from racing a signer nonce.
    for (const signer of Object.values(manifest.roles).sort()) {
      const path = resolve(directory, `${chainId}-${signer.toLowerCase()}.lock`);
      const file = await open(path, 'wx', 0o600);
      locks.push({ file, path });
      await file.writeFile(
        JSON.stringify({ pid: process.pid, request_id: manifest.request_id, manifest_hash: hash }) +
          '\n',
      );
      await file.sync();
    }
    try {
      const body = await readFile(path);
      if (body.length > 1048576) return deny();
      const saved = z
        .object({
          version: z.literal(1),
          manifest_hash: z.literal(hash),
          entries: z.array(reservationSchema).max(64),
        })
        .strict()
        .parse(JSON.parse(body.toString('utf8')));
      entries = saved.entries;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return {
      get entries() {
        return entries;
      },
      async reserve(entry) {
        reservationSchema.parse(entry);
        if (closed || entries.length >= 64) return deny();
        const prior = entries.find(
          (item) => item.signer === entry.signer && item.nonce === entry.nonce,
        );
        if (prior) {
          if (!isDeepStrictEqual(prior, entry)) return deny();
          return;
        }
        const next = [...entries, entry];
        const temporary = path + '.' + randomUUID() + '.tmp';
        try {
          const file = await open(temporary, 'wx', 0o600);
          try {
            await file.writeFile(
              JSON.stringify({ version: 1, manifest_hash: hash, entries: next }) + '\n',
            );
            await file.sync();
          } finally {
            await file.close();
          }
          await rename(temporary, path);
          entries = next;
        } finally {
          await unlink(temporary).catch(() => {});
        }
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export function createWalletService({
  manifest,
  mode = 'capture',
  accounts = new Map(),
  readManifest,
  capture,
  rpc,
  journal,
  now = Date.now,
  waitMs = 90000,
  pollMs = 200,
}) {
  if (
    !['capture', 'wait'].includes(mode) ||
    waitMs < 0 ||
    waitMs > 90000 ||
    (mode === 'capture' && accounts.size)
  )
    return deny();
  const initial = validateWalletManifest(manifest, now());
  if (
    mode === 'wait' &&
    (accounts.size !== Object.keys(initial.roles).length ||
      [...accounts].some(
        ([key, account]) => key !== account.address || !Object.values(initial.roles).includes(key),
      ))
  )
    return deny();
  const base = json({ ...initial, approvals: [] });
  if (mode === 'wait' && !journal) return deny();
  const signed = new Map(),
    nonceBindings = new Map();
  let reserved = 0n,
    signing = false,
    stopped = false,
    pending = Promise.resolve();
  for (const entry of journal?.entries ?? []) {
    reservationSchema.parse(entry);
    const key = entry.signer + ':' + entry.nonce;
    if (
      nonceBindings.has(key) ||
      !Object.values(initial.roles).includes(entry.signer) ||
      BigInt(entry.cost) <= 0n
    )
      return deny();
    nonceBindings.set(key, entry.digest);
    reserved += BigInt(entry.cost);
  }
  if (reserved > BigInt(initial.total_transaction_budget_wei)) return deny();
  const fresh = async () => {
    if (stopped) return deny();
    const current = validateWalletManifest(await readManifest(), now());
    if (json({ ...current, approvals: [] }) !== base) return deny();
    return current;
  };
  const approved = (m, p) =>
    m.approvals.some(
      (entry) =>
        entry.kind === p.kind &&
        entry.digest === p.digest &&
        entry.signer === p.signer &&
        Date.parse(entry.approved_at) <= now() &&
        Date.parse(entry.expires_at) > now() &&
        Date.parse(entry.expires_at) <= Date.parse(m.expires_at) &&
        Date.parse(entry.expires_at) - Date.parse(entry.approved_at) > 0 &&
        Date.parse(entry.expires_at) - Date.parse(entry.approved_at) <= 300000,
    );
  const call = async (method, params = [], signal = new globalThis.AbortController().signal) => {
    const m = await fresh();
    if (!Array.isArray(params)) return deny();
    if (method === 'eth_chainId' && !params.length) return '0xaa36a7';
    if (method === 'eth_accounts' && !params.length) return Object.values(m.roles);
    if (method === 'eth_signTransaction' || method === 'eth_signTypedData_v4') {
      if (signing) return deny();
      signing = true;
      let finish;
      pending = new Promise((done) => {
        finish = done;
      });
      try {
        if (params.length !== (method === 'eth_signTransaction' ? 1 : 2)) return deny();
        const proposal =
          method === 'eth_signTransaction'
            ? transactionProposal(m, params[0])
            : typedDataProposal(m, params[0], params[1], now());
        await capture(
          canonical({
            ...proposal,
            cost: undefined,
            observed_at: new Date(now()).toISOString(),
            signature_created: false,
          }),
        );
        if (mode === 'capture') return deny();
        const key = proposal.kind + ':' + proposal.signer + ':' + proposal.digest;
        const started = performance.now();
        while (!approved(await fresh(), proposal)) {
          if (signal.aborted || performance.now() - started >= waitMs) return deny();
          await delay(Math.min(pollMs, waitMs), undefined, { signal });
        }
        if (signal.aborted) return deny();
        // Expiration and exact typed-data bounds are checked again after human review.
        if (proposal.kind === 'typed_data')
          typedDataProposal(await fresh(), proposal.signer, proposal.typed_data, now());
        const account = accounts.get(proposal.signer);
        if (!account) return deny();
        if (signed.has(key)) return signed.get(key);
        if (proposal.kind === 'transaction') {
          const binding = proposal.signer + ':' + proposal.transaction.nonce;
          const existing = nonceBindings.has(binding);
          if (
            (nonceBindings.has(binding) && nonceBindings.get(binding) !== proposal.digest) ||
            (!existing && reserved + proposal.cost > BigInt(m.total_transaction_budget_wei))
          )
            return deny();
          if (
            quantity(await rpc('eth_getTransactionCount', [proposal.signer, 'pending'], signal)) !==
            BigInt(proposal.transaction.nonce)
          )
            return deny();
          if (signal.aborted || !approved(await fresh(), proposal)) return deny();
          await journal.reserve({
            digest: proposal.digest,
            signer: proposal.signer,
            nonce: proposal.transaction.nonce,
            cost: proposal.cost.toString(),
          });
          if (!existing) reserved += proposal.cost;
          nonceBindings.set(binding, proposal.digest);
          if (signal.aborted || !approved(await fresh(), proposal)) return deny();
          const signature = await account.signTransaction(proposal.transaction);
          signed.set(key, signature);
          return signature;
        }
        if (signal.aborted || !approved(await fresh(), proposal)) return deny();
        const signature = await account.signTypedData(proposal.typed_data);
        signed.set(key, signature);
        return signature;
      } finally {
        signing = false;
        finish();
      }
    }
    let allowed = ['eth_gasPrice', 'eth_maxPriorityFeePerGas'].includes(method) && !params.length;
    if (method === 'eth_getBlockByNumber')
      allowed = params.length === 2 && params[0] === 'latest' && params[1] === false;
    if (method === 'eth_getTransactionCount' || method === 'eth_getBalance')
      allowed =
        params.length === 2 &&
        Object.values(m.roles).includes(getAddress(params[0])) &&
        ['latest', 'pending'].includes(params[1]);
    if (method === 'eth_estimateGas' && params.length === 1) {
      const tx = z
        .object({
          from: z.string(),
          to: z.string(),
          data: bytes.optional(),
          value: z.string().optional(),
          nonce: z.string().optional(),
          gas: z.string().optional(),
          gasPrice: z.string().optional(),
          maxFeePerGas: z.string().optional(),
          maxPriorityFeePerGas: z.string().optional(),
          type: z.string().optional(),
          chainId: z.string().optional(),
          accessList: z.array(z.never()).max(0).optional(),
        })
        .strict()
        .parse(params[0]);
      signerRole(m, tx.from);
      allowed = targetAllowed(m, tx.to) && quantity(tx.value ?? '0x0') === 0n;
    }
    if (!allowed) return deny();
    return rpc(method, params, signal);
  };
  return Object.assign(call, {
    async stop() {
      stopped = true;
      await pending;
    },
  });
}

async function boundedBody(stream, limit = 131072) {
  const chunks = [];
  let count = 0;
  for await (const chunk of stream) {
    count += chunk.length;
    if (count > limit) return deny();
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function createWalletServer(service) {
  const server = createServer(async (req, res) => {
    const controller = new globalThis.AbortController();
    res.once('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    let id = null;
    try {
      const port = server.address()?.port;
      if (
        req.method !== 'POST' ||
        req.url !== '/' ||
        req.headers.host !== `127.0.0.1:${port}` ||
        req.headers.origin !== undefined ||
        req.headers['sec-fetch-site'] !== undefined ||
        req.socket.remoteAddress !== '127.0.0.1' ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')
      )
        return deny();
      const wire = z
        .object({
          jsonrpc: z.literal('2.0'),
          id: z.union([z.number().int(), z.string().max(128)]),
          method: z.string().max(64),
          params: z.array(z.unknown()).max(2).optional(),
        })
        .strict()
        .parse(await boundedBody(req));
      id = wire.id;
      const result = await service(wire.method, wire.params, controller.signal);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    } catch {
      if (!res.destroyed) {
        res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: { code: -32000, message: 'Wallet capability denied' },
          }),
        );
      }
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}

async function run() {
  const args = process.argv.slice(2);
  if (
    args.length !== 8 ||
    args[0] !== '--manifest' ||
    args[2] !== '--capture-dir' ||
    args[4] !== '--mode' ||
    args[6] !== '--port'
  )
    return deny();
  const [manifestFile, captureDir, mode, rawPort] = [args[1], args[3], args[5], args[7]];
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !['capture', 'wait'].includes(mode))
    return deny();
  const readManifest = async () => {
    const body = await readFile(resolve(manifestFile));
    if (body.length > 1048576) return deny();
    return JSON.parse(body.toString('utf8'));
  };
  const manifest = validateWalletManifest(await readManifest());
  const rpc = async (method, params, signal) => {
    const response = await globalThis.fetch(manifest.rpc_url, {
      method: 'POST',
      redirect: 'error',
      signal: globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(10000)]),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (!response.ok || !response.body) return deny();
    const result = await boundedBody(response.body, 262144);
    if (result.error || result.id !== 1 || result.jsonrpc !== '2.0') return deny();
    return result.result;
  };
  if ((await rpc('eth_chainId', [], new globalThis.AbortController().signal)) !== '0xaa36a7')
    return deny();
  const journal = mode === 'wait' ? await openWalletJournal(manifest) : undefined;
  let accounts = new Map();
  try {
    accounts =
      mode === 'wait'
        ? operationalAccounts(manifest, await boundedBody(process.stdin, 8192))
        : accounts;
    await mkdir(resolve(captureDir), { recursive: true });
    let captureCount = 0;
    const service = createWalletService({
      manifest,
      mode,
      accounts,
      readManifest,
      rpc,
      journal,
      capture: async (proposal) => {
        if (++captureCount > 128) return deny();
        await writeFile(
          resolve(
            captureDir,
            `${manifest.request_id}-${proposal.digest.slice(2)}-${randomUUID()}.json`,
          ),
          JSON.stringify(proposal, null, 2) + '\n',
          { flag: 'wx', mode: 0o600 },
        );
      },
    });
    const server = createWalletServer(service);
    await new Promise((resolveListen, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolveListen);
    });
    process.stdout.write(`Restricted wallet RPC ready on 127.0.0.1:${port} (${mode}).\n`);
    let closing;
    const close = () => {
      if (!closing) {
        server.closeAllConnections();
        server.close();
        closing = service
          .stop()
          .then(() => journal?.close())
          .finally(() => accounts.clear());
        closing.catch(() => {
          process.stderr.write('Wallet shutdown requires journal reconciliation.\n');
          process.exitCode = 1;
        });
      }
    };
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, close);
    const expiry = setTimeout(close, Date.parse(manifest.expires_at) - Date.now());
    server.once('close', () => clearTimeout(expiry));
  } catch (error) {
    accounts.clear();
    await journal?.close();
    throw error;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  run().catch(() => {
    process.stderr.write('Restricted wallet RPC startup failed.\n');
    process.exitCode = 1;
  });
