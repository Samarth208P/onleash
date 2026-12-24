import Link from 'next/link';
import type { ReactNode } from 'react';
import { HomeMotion } from './home-motion';
import { Logo } from './chrome';
import { chainEvidence, short, txUrl } from '../lib/chain-evidence';
import './invitation-base.css';
import './home.css';

/** A word in the hero headline, masked so it can rise into place. */
function W({ children }: { children: ReactNode }) {
  return (
    <span className="w">
      <span>{children}</span>
    </span>
  );
}

/** One of our rendered pieces, sized by the type around it. Draggable ones can be thrown around. */
function Art({
  name,
  w,
  h,
  className = '',
  drag = false,
}: {
  name: string;
  w: number;
  h: number;
  className?: string;
  drag?: boolean;
}) {
  const img = (
    <img
      src={`/art/${name}.webp`}
      width={w}
      height={h}
      alt=""
      draggable={false}
      className={drag ? '' : `h-obj ${className}`}
    />
  );
  return drag ? (
    <span className={`h-obj h-drag ${className}`} aria-hidden="true">
      {img}
    </span>
  ) : (
    img
  );
}

const ART = {
  leash: ['leash-hero', 1512, 1083],
  agent: ['agent', 900, 1347],
  shield: ['shield', 900, 1004],
  pass: ['pass', 800, 1424],
} as const;

function ConsentMock() {
  return (
    <div className="mock" aria-hidden="true">
      <div className="mock-bar">
        <span className="mock-logo">
          <Logo />
        </span>
        onleash
        <span className="mock-chip">Example</span>
      </div>
      <p className="mock-eyebrow">Access request</p>
      <p className="mock-title">Review permissions.</p>
      <div className="mock-row">
        <span>Role</span>
        <b>Judge assistant</b>
      </div>
      <div className="mock-row">
        <span>Call limit</span>
        <b>500 calls</b>
      </div>
      <div className="mock-row mock-agree">
        <i className="mock-tick" />
        <b>I approve exactly this access</b>
      </div>
      <span className="mock-btn">Approve and connect</span>
    </div>
  );
}

function EvidenceMock() {
  const rows: [string, string, string][] = [
    ['GitHub account age', 'Verified', 'ok'],
    ['Repository contributions', 'Verified', 'ok'],
    ['Onchain activity', 'Verified', 'ok'],
    ['Team membership', 'Waiting', 'wait'],
  ];
  return (
    <div className="mock mock-wide" aria-hidden="true">
      <div className="mock-bar">
        <span className="mock-logo">
          <Logo />
        </span>
        Builder qualification
        <span className="mock-chip">Example</span>
      </div>
      {rows.map(([label, state, tone], i) => (
        <div className="mock-row" key={label}>
          <span>{label}</span>
          <b className={`mock-state ${tone}`}>{state}</b>
          <time>12:0{i + 2}</time>
        </div>
      ))}
    </div>
  );
}

function RevokeMock() {
  return (
    <div className="mock mock-revoke" aria-hidden="true">
      <div className="mock-row">
        <span>Revoke access</span>
        <b className="mock-state no">Any time</b>
      </div>
      <p className="mock-toast">Credentials stop working immediately.</p>
    </div>
  );
}

const features = [
  {
    tone: 'lav',
    title: 'Approve exactly what’s needed',
    text: 'Organizations ask for a role and a call limit. You see the full scope, sign once and your agent connects. Nothing more.',
    href: '/platform',
    cta: 'Open platform',
    mock: <ConsentMock />,
    art: [
      ['pass', 'f-pass'],
      ['agent', 'f-agent'],
    ],
  },
  {
    tone: 'sun',
    title: 'Pull the leash any time',
    text: 'Revoke a connection or disable an agent from your workspace. Its credentials stop working at once.',
    href: '/platform',
    cta: 'Manage access',
    mock: <RevokeMock />,
    art: [['leash', 'f-leash']],
  },
  {
    tone: 'mint',
    title: 'Verify before you trust',
    text: 'Ask participants for GitHub and onchain checks. Every result carries its source and its timestamp.',
    href: '/dashboard/new',
    cta: 'Create a legacy request',
    mock: <EvidenceMock />,
    art: [['shield', 'f-shield']],
  },
] as const;

const sides = [
  {
    tone: 'sky',
    art: 'agent',
    who: 'For agent builders',
    title: 'Register once. Connect anywhere.',
    text: 'One identity for your agent, scoped credentials for every organization it works with.',
    href: '/platform',
    cta: 'Open platform',
  },
  {
    tone: 'mint',
    art: 'shield',
    who: 'For organizers',
    title: 'Ask. Verify. Decide.',
    text: 'Create a request, choose the checks and review verified evidence for every participant.',
    href: '/dashboard',
    cta: 'Open legacy qualification',
  },
  {
    tone: 'lav',
    art: 'pass',
    who: 'For participants',
    title: 'Sign only what you agree to.',
    text: 'Open your private link, review the request and approve the access you are comfortable with.',
    href: '/setup',
    cta: 'Legacy participant setup',
  },
] as const;

/** Real recorded outcomes: a scripted policy test appears only once its rejection was mined. */
const proof = [
  {
    tone: 'ok',
    tag: 'Allowed',
    title: 'Research receipt submitted',
    text: 'The agent recorded its verified result. Its governed account permits exactly this call.',
    hash: chainEvidence.allowed.hash,
  },
  ...(chainEvidence.rejected
    ? [
        {
          tone: 'no',
          tag: 'Stopped',
          title: 'Forbidden call reverted',
          text: 'A scripted test called a target outside the policy. The account refused it onchain.',
          hash: chainEvidence.rejected.transaction_hash,
        },
      ]
    : []),
];

const tiles = ['sky', 'sun', 'mint', 'lav', 'blue', 'ember'] as const;

function TileArt({ pick }: { pick: number }) {
  const [name, w, h] = ART[(['agent', 'shield', 'pass'] as const)[pick]!];
  return <img src={`/art/${name}.webp`} width={w} height={h} alt="" loading="lazy" />;
}

export default function Home() {
  return (
    <main className="home">
      <HomeMotion />
      <section className="panel first sky h-hero" aria-labelledby="home-title">
        <h1 id="home-title" className="h-title">
          <span className="h-line l1">
            <W>Let</W> <Art name="agent" w={900} h={1347} className="o-agent" drag /> <W>agents</W>
          </span>
          <span className="h-line l2">
            <W>in,</W> <Art name="leash-hero" w={1512} h={1083} className="o-leash" /> <W>on</W>
          </span>
          <span className="h-line l3">
            <span className="slant">
              <W>your</W> <W>terms</W>
            </span>
            <Art name="shield" w={900} h={1004} className="o-shield" drag />
          </span>
        </h1>
        <Art name="pass" w={800} h={1424} className="o-pass" drag />
        <div className="h-foot">
          <p>
            One identity for every agent. Scoped access, signed consent and a full record of use.
            Revoke it any time.
          </p>
          <div className="actions">
            <Link href="/platform" className="btn black go">
              Get started
            </Link>
            <Link href="/demo" className="btn">
              Try with sample data
            </Link>
          </div>
        </div>
        <span className="h-scroll" aria-hidden="true">
          Scroll
        </span>
      </section>

      <section className="panel h-features" aria-labelledby="features-title">
        <h2 id="features-title" className="say h-intro split">
          Your shortcut to agents you can trust.
        </h2>
        {features.map((f) => (
          <article className="h-feat" key={f.title}>
            <div className={`h-card ${f.tone}`}>
              <div className="h-art">
                {f.art.map(([key, cls]) => {
                  const [name, w, h] = ART[key];
                  return (
                    <img
                      key={key}
                      className={`f-art ${cls}`}
                      src={`/art/${name}.webp`}
                      width={w}
                      height={h}
                      alt=""
                      loading="lazy"
                    />
                  );
                })}
                {f.mock}
              </div>
            </div>
            <div className="h-feat-copy">
              <h3 className="h-big split">{f.title}</h3>
              <p>{f.text}</p>
              <Link href={f.href} className="btn black go">
                {f.cta}
              </Link>
            </div>
          </article>
        ))}
      </section>

      <section className="h-tiles" aria-hidden="true">
        {[-1, 1].map((dir) => (
          <div className="h-row" data-dir={dir} key={dir}>
            <div className="h-track">
              {[0, 1].map((copy) =>
                (dir < 0 ? tiles : [...tiles].reverse()).map((tone, i) => (
                  <div className={`h-tile ${tone}`} key={`${copy}-${tone}`}>
                    {i % 3 === 1 ? (
                      <TileArt pick={(i + (dir > 0 ? 1 : 0)) % 3} />
                    ) : (
                      <span className="slant">onleash</span>
                    )}
                  </div>
                )),
              )}
            </div>
          </div>
        ))}
      </section>

      <section className="panel h-proof" aria-labelledby="proof-title">
        <div className="h-proof-copy">
          <h2 id="proof-title" className="h-big split">
            See it hold.
          </h2>
          <p>
            One real agent, one real request, run on {chainEvidence.network}. One call went through
            and one was stopped. Check both on a public explorer.
          </p>
          <Link href="/evidence" className="btn black go">
            See the evidence
          </Link>
        </div>
        <ul className="h-proof-list">
          {proof.map((p) => (
            <li key={p.hash}>
              <b className={`mock-state ${p.tone}`}>{p.tag}</b>
              <h3>{p.title}</h3>
              <p>{p.text}</p>
              <a href={txUrl(p.hash)} target="_blank" rel="noreferrer noopener">
                Transaction {short(p.hash)} ↗
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel h-sides" aria-labelledby="sides-title">
        <h2 id="sides-title" className="h-big h-center split">
          One leash. <span className="slant">Three sides.</span>
        </h2>
        <div className="h-side-grid">
          {sides.map((s) => {
            const [name, w, h] = ART[s.art];
            return (
              <Link className={`h-side ${s.tone}`} href={s.href} key={s.who}>
                <img src={`/art/${name}.webp`} width={w} height={h} alt="" loading="lazy" />
                <span className="eyebrow">{s.who}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
                <span className="btn black go">{s.cta}</span>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="panel h-close" aria-labelledby="close-title">
        <img className="c-art c-shield" src="/art/shield.webp" alt="" loading="lazy" />
        <img className="c-art c-agent" src="/art/agent.webp" alt="" loading="lazy" />
        <h2 id="close-title" className="say split">
          Govern your agents without the hassle.
        </h2>
        <div className="actions">
          <Link href="/platform" className="btn black go">
            Open platform
          </Link>
          <Link href="/guide" className="btn">
            Read the guide
          </Link>
        </div>
      </section>
    </main>
  );
}
