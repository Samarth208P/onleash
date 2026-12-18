import { Rise } from '../rise';
import type { Metadata } from 'next';
import Link from 'next/link';
import { addressUrl, chainEvidence as e, short, txUrl } from '../../lib/chain-evidence';
import { Outcomes } from './outcomes';

export const metadata: Metadata = {
  title: 'Onchain evidence',
  description: 'Public Sepolia evidence for an agent qualified through onleash.',
};

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children} ↗
    </a>
  );
}

export default function Evidence() {
  const repo = `https://github.com/${e.repository}`;
  return (
    <main className="work">
      <div className="band">
        <span className="chip">Public evidence</span>
        <h1>
          <Rise>A qualified agent, onchain.</Rise>
        </h1>
        <p className="intro">
          One real request, run on {e.network}. Every value below was recorded when it happened and
          links to a public explorer, so you can check it yourself.
        </p>
      </div>
      <div className="grid">
        <section className="card">
          <h2>Identity and account</h2>
          {(
            [
              ['ENS name', <code key="ens">{e.ensName}</code>],
              [
                'ERC-8004 identity',
                <Ext key="id" href={addressUrl(e.erc8004.registry)}>
                  Token {e.erc8004.tokenId}
                </Ext>,
              ],
              [
                'Governed account',
                <Ext key="acct" href={addressUrl(e.account)}>
                  {short(e.account)}
                </Ext>,
              ],
              ...e.roles.map(
                (r) =>
                  [
                    r.label,
                    <Ext key={r.label} href={addressUrl(r.address)}>
                      {short(r.address)}
                    </Ext>,
                  ] as const,
              ),
            ] as const
          ).map(([k, v]) => (
            <div className="kv" key={k}>
              <span>{k}</span>
              <span>{v}</span>
            </div>
          ))}
        </section>
        <section className="card lav">
          <h2>The task</h2>
          <p>
            The agent researched the public repository <Ext href={repo}>{e.repository}</Ext> at
            commit <Ext href={`${repo}/commit/${e.commit}`}>{e.commit.slice(0, 7)}</Ext>. All eight
            checks passed, and the receiving portal admitted the agent.
          </p>
          <p>
            Qualification is short-lived by design: the portal rechecks it on every visit, so this
            record shows what was observed, not access that lasts.
          </p>
          <div className="actions">
            <Link className="btn black go" href="/dashboard">
              Open qualification
            </Link>
          </div>
        </section>
      </div>
      <Outcomes evidence={e} />
      <section className="card setup-tx">
        <h2>Setup transactions</h2>
        <p>The steps that gave the agent its name, identity and restricted account.</p>
        <ol>
          {e.setup.map((t) => (
            <li key={t.hash}>
              <span>{t.step}</span>
              <Ext href={txUrl(t.hash)}>{short(t.hash)}</Ext>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
