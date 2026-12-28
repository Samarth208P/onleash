'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { addressUrl, blockUrl, short, testEth, txUrl } from '../../lib/chain-evidence';
import { checkIds, type CheckId, type CheckState, type Snapshot } from '../../lib/sepolia-status';
import deployment from '../../../../../docs/deployments/onleash-sepolia-2026-12-28.json';
import { Rise } from '../rise';

const tabs = {
  overview: 'Overview',
  transactions: 'Transactions',
  privacy: 'Privacy & access',
  pilot: 'Agent pilot',
};
const icons = {
  ens_parent:
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20Z',
  ens_permissions: 'M14 15a6.5 6.5 0 1 0-5-5L2 17v5h5v-3h3v-2l2-2ZM16 8h.1',
  identity_registry:
    'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM15 10h4m-4 4h3M6 16q3-4 6 0M9 12a2 2 0 1 0 0-4 2 2 0 1 0 0 4Z',
  account_factory: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm0 20V12l9-5M3 7l9 5m-4.5-7.5 9 5',
  receipt: 'M5 2h14v20l-3.5-2-3.5 2-3.5-2L5 22ZM9 7h6m-6 5 2 2 4-4',
  refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
  passed: 'm4 12 5 5L20 6',
  blocked: 'M12 7v6m0 4h.1M12 22a10 10 0 1 0 0-20 10 10 0 1 0 0 20Z',
  unavailable: 'M5 12h14',
  skipped: 'M5 12h14',
  checking: 'M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 1 0 0 20Z',
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={icons[name]} />
    </svg>
  );
}
const copy: Record<CheckId, [string, string, string]> = {
  ens_parent: [
    'ENS ownership',
    'The owner, resolver and registry match the deployment. The name is active.',
    'Ask the owner to confirm the name is active and the registry and resolver still match.',
  ],
  ens_permissions: [
    'Issuer permissions',
    'The pilot issuer can register subnames. It has no shared resolver rights.',
    'Root permissions differ from the approved roles. Ask the owner to review them before publishing.',
  ],
  identity_registry: [
    'Agent registry',
    'The ERC-8004 registry points to the expected identity contract.',
    'The agent registry differs from the expected deployment. Pause identity publication.',
  ],
  account_factory: [
    'Account factory',
    'The factory uses the expected governed account implementation.',
    'The account factory differs from the reviewed setup. Pause account creation.',
  ],
  receipt: [
    'Receipt contract',
    'Contract code is present and the organizer address matches.',
    'The code is missing or the organizer changed. Check the destination before approving receipts.',
  ],
};
const labels = {
  passed: 'Verified',
  blocked: 'Mismatch',
  unavailable: 'Unavailable',
  skipped: 'Skipped',
  checking: 'Checking',
};
const steps = {
  resolver: 'Deploy the name resolver',
  subregistry: 'Deploy the subname registry',
  commit: 'Commit to the name',
  mint: 'Mint test tokens',
  approve: 'Approve the registration fee',
  register: 'Register onleash.eth',
  grantIssuer: 'Grant subname registration rights',
};
function Explorer({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="chain-link" href={href} target="_blank" rel="noreferrer noopener">
      {children} <span aria-hidden>↗</span>
    </a>
  );
}
const number = (value: string) => Number(value).toLocaleString('en-US');
function Transactions() {
  return (
    <section>
      <div className="chain-heading">
        <h2>Deployment history</h2>
        <p>
          Seven recorded transactions for onleash.eth, newest first. Open a receipt on Sepolia
          Etherscan to check its current status.
        </p>
      </div>
      <ol className="chain-txs">
        {(Object.keys(steps) as (keyof typeof steps)[]).reverse().map((key) => {
          const tx = deployment.transactions[key];
          return (
            <li key={key}>
              <div>
                <strong>{steps[key]}</strong>
                <small>Block {number(tx.block)}</small>
              </div>
              <span>
                {testEth(String(BigInt(tx.gasPriceWei) * BigInt(tx.gasUsed)))}
                <small>Network fee</small>
              </span>
              <Explorer href={txUrl(tx.hash)}>{short(tx.hash)}</Explorer>
            </li>
          );
        })}
      </ol>
      <p className="chain-note">
        The registration used {deployment.mockUsdc} mock USDC on the test network. Network fees are
        shown separately. These transactions contain no participant records.
      </p>
    </section>
  );
}

function Privacy() {
  return (
    <section className="chain-columns">
      <div>
        <div className="chain-heading">
          <h2>What becomes public?</h2>
          <p>For new agent registrations, review these details before you sign.</p>
        </div>
        {[
          [
            'Visible on Sepolia',
            'A random subname, identity token, commitments, wallet roles, permission deadlines, transaction inputs and timing can be public indefinitely. Reusing addresses can link separate requests.',
          ],
          [
            'Kept off the chain',
            'The private opening that links a commitment to your request, runtime URL, repository, research and signed report stay off-chain. Share reports only with trusted recipients.',
          ],
          [
            'How access is decided',
            'A signature records consent. Separate transactions publish the identity and apply permissions. The receiving portal checks the signed report, current owners, account policy and receipt. A transfer, expired permission or missing proof can stop access.',
          ],
          [
            'After withdrawal',
            'Withdrawing consent stops new Onleash operations on the request. The organizer must revoke any remaining on-chain permission separately. Withdrawal cannot erase public history.',
          ],
        ].map(([title, text]) => (
          <div className="chain-topic" key={title}>
            <strong>{title}</strong>
            <p>{text}</p>
          </div>
        ))}
      </div>
      <aside className="chain-aside">
        <span className="eyebrow">Private verification</span>
        <h3>Audit proofs</h3>
        <p>
          Check a report and its inclusion proof locally. Only a batch root is designed to go
          on-chain. The audit anchor is a local pilot.
        </p>
        <p>Inclusion proves a report was in a batch. It gives no current access.</p>
        <p>Keep the report, proof and private opening off public explorers.</p>
      </aside>
    </section>
  );
}

function Registration() {
  return (
    <aside className="chain-aside">
      <span className="eyebrow">Deployment record</span>
      <h3>{deployment.name}</h3>
      <dl>
        <div>
          <dt>Registered until</dt>
          <dd>
            <time dateTime={deployment.expiryUtc}>
              {new Date(deployment.expiryUtc).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                timeZone: 'UTC',
              })}{' '}
              UTC
            </time>
          </dd>
        </div>
        {(
          [
            ['Owner', deployment.owner],
            ['Pilot issuer', deployment.issuer],
            ['Resolver', deployment.resolver],
            ['Subregistry', deployment.subregistry],
          ] as const
        ).map(([label, address]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Explorer href={addressUrl(address)}>{short(address)}</Explorer>
            </dd>
          </div>
        ))}
      </dl>
      <p>
        The issuer grant covers all available subnames until revoked. It does not transfer ownership
        of onleash.eth.
      </p>
    </aside>
  );
}

function Overview({ snapshot, loading }: { snapshot: Snapshot | null; loading: boolean }) {
  const affected = (state: CheckState) =>
    checkIds
      .filter((id) => snapshot?.checks[id] === state)
      .map((id) => copy[id][0])
      .join(', ');
  const mismatches = affected('blocked');
  const missing = affected('unavailable');
  const count = checkIds.filter((id) => snapshot?.checks[id] === 'passed').length;
  return (
    <div className="chain-columns">
      <section>
        <div className="chain-heading">
          <h2>Network checks</h2>
          <p role="status">
            {!snapshot
              ? loading
                ? 'Reading Sepolia. No wallet connection needed.'
                : 'No current results. Refresh in a moment before relying on these checks.'
              : mismatches
                ? `Pause publication and review changes to ${mismatches}.`
                : count < checkIds.length
                  ? `${count} of ${checkIds.length} checks passed. Could not verify ${missing || 'all permissions'}. Refresh before proceeding.`
                  : 'All five checks passed. Each agent still needs individual approval.'}
          </p>
        </div>
        <ul className="chain-list">
          {checkIds.map((id) => {
            const [title, success, failure] = copy[id];
            const state: CheckState | 'checking' =
              snapshot?.checks[id] ?? (loading ? 'checking' : 'unavailable');
            const description =
              state === 'skipped'
                ? 'Verify the parent name first.'
                : state === 'passed'
                  ? success
                  : state === 'blocked'
                    ? failure
                    : state === 'checking'
                      ? 'Waiting for the network.'
                      : 'No verified result. Try a fresh network check.';
            return (
              <li key={id}>
                <span className="chain-icon">
                  <Icon name={id} />
                </span>
                <strong>{title}</strong>
                <p>{description}</p>
                <span className="chain-badge" data-state={state}>
                  <Icon name={state} />
                  {labels[state]}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="chain-note">
          Results can be reused for 30 seconds and expire after five minutes. These checks cover
          shared contracts. They cannot confirm an agent’s identity, permissions, gas balance or
          right to access a service.
        </p>
      </section>
      <Registration />
    </div>
  );
}

export function StatusCenter({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<keyof typeof tabs>('overview');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    function readTab() {
      const key = location.hash.slice(1);
      if (key === 'outcomes-title') {
        setTab('pilot');
        requestAnimationFrame(() => document.getElementById(key)?.scrollIntoView());
      } else setTab(Object.hasOwn(tabs, key) ? (key as keyof typeof tabs) : 'overview');
    }
    readTab();
    window.addEventListener('hashchange', readTab);
    return () => window.removeEventListener('hashchange', readTab);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 21000);
    let active = true;
    async function read() {
      try {
        const response = await fetch('/evidence/status', {
          signal: controller.signal,
          cache: 'no-store',
          credentials: 'omit',
        });
        const next: Snapshot | null = response.ok ? await response.json() : null;
        if (active) {
          const current =
            next &&
            Date.parse(next.expiresAt) > Date.now() &&
            Date.parse(next.observedAt) <= Date.now() + 30000;
          setSnapshot(current ? next : null);
          setExpired(Boolean(next && !current));
        }
      } catch {
        if (active) setSnapshot(null);
      } finally {
        clearTimeout(timeout);
        if (active) setLoading(false);
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [revision]);
  useEffect(() => {
    if (!snapshot) return;
    const expire = () => {
      if (Date.now() >= Date.parse(snapshot.expiresAt)) {
        setSnapshot(null);
        setExpired(true);
      }
    };
    const timer = setTimeout(expire, Math.max(0, Date.parse(snapshot.expiresAt) - Date.now()));
    document.addEventListener('visibilitychange', expire);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', expire);
    };
  }, [snapshot]);
  return (
    <main className="chain-center">
      <header className="chain-hero">
        <div
          className="chain-orbit"
          aria-hidden
          data-verified={!!snapshot && checkIds.every((id) => snapshot.checks[id] === 'passed')}
        >
          <span />
          <span />
        </div>
        <div className="eyebrow">
          <svg viewBox="0 0 20 32" width="14" height="23" aria-hidden>
            <path d="M10 0 0 16l10 6 10-6ZM0 18l10 14 10-14-10 6Z" />
            <path fill="#fff" opacity=".5" d="M10 0v22l10-6Zm0 24v8l10-14Z" />
          </svg>
          Ethereum · Test network
        </div>
        <h1>
          <Rise>Sepolia status</Rise>
        </h1>
        <div className="chain-live">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              setLoading(true);
              setExpired(false);
              refresh((r) => r + 1);
            }}
          >
            <Icon name="refresh" />
            {loading ? 'Checking…' : 'Refresh'}
          </button>
          <span aria-live="polite">
            {snapshot ? (
              <>
                <Explorer href={blockUrl(snapshot.block)}>Block {number(snapshot.block)}</Explorer>{' '}
                ·{' '}
                <time dateTime={snapshot.observedAt}>{snapshot.observedAt.slice(11, 19)} UTC</time>
              </>
            ) : loading ? (
              'Reading network…'
            ) : expired ? (
              'Check expired · Refresh to verify'
            ) : (
              'Live checks unavailable'
            )}
          </span>
        </div>
      </header>
      <nav className="chain-nav" aria-label="Sepolia evidence">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
          <a key={key} href={'#' + key} aria-current={key === tab ? 'page' : undefined}>
            {tabs[key]}
            {key === 'transactions' && <span>{Object.keys(steps).length}</span>}
          </a>
        ))}
      </nav>
      {tab === 'overview' ? (
        <Overview snapshot={snapshot} loading={loading} />
      ) : tab === 'transactions' ? (
        <Transactions />
      ) : tab === 'privacy' ? (
        <Privacy />
      ) : (
        children
      )}
    </main>
  );
}
