'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useId, useRef, type ReactNode } from 'react';
import './platform-motion.css';
import { SmoothScroll } from './smooth';
export function notify(text: string) {
  window.dispatchEvent(new CustomEvent('onleash-notice', { detail: text }));
}
export function Info({ label, children }: { label: string; children: ReactNode }) {
  const id = useId(),
    [open, set] = useState(false);
  return (
    <span
      className="hint"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') set(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') set(false);
      }}
    >
      <button
        type="button"
        className="info"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Escape') set(false);
        }}
        onClick={() => set((was) => !was)}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) set(true);
        }}
        onBlur={() => set(false)}
      >
        <span>i</span>
      </button>
      {open && (
        <span role="tooltip" id={id}>
          {children}
        </span>
      )}
    </span>
  );
}
export function ErrorBubble({ text }: { text: string }) {
  const [open, set] = useState(true);
  return open ? (
    <div role="alert" className="bubble">
      {text}
      <button aria-label="Dismiss notification" onClick={() => set(false)}>
        ×
      </button>
    </div>
  ) : null;
}
const links = [
  ['/platform', 'Agent platform'],
  ['/platform/organizations', 'For organizations'],
  ['/evidence', 'Sepolia status'],
  ['/guide', 'Guide'],
  ['/dashboard', 'Legacy qualification'],
  ['/setup', 'Legacy participant setup'],
] as const;
/** The held mark: an "o" whose opening curves around the agent, the dot, without touching it. */
export function Logo() {
  return (
    <svg viewBox="3.5 3.5 56 56" fill="currentColor" aria-hidden>
      <path d="M24.553 4.376A28 28 0 1 1 7.406 17.236A11.5 11.5 0 0 0 19.257 25.616A13 17.5 0 1 0 29.982 14.12A11.5 11.5 0 0 0 24.553 4.376Z" />
      <circle cx="18.482" cy="14.142" r="6.5" />
    </svg>
  );
}
/**
 * Floating navigation. Where the menu fits on one row it opens at the top of the homepage and folds
 * into the plus button once the visitor scrolls. On smaller screens it is a panel that starts closed.
 */
function Nav({ path }: { path: string }) {
  const toggle = useRef<HTMLButtonElement>(null);
  const [top, setTop] = useState(true),
    [wide, setWide] = useState(false),
    [choice, setChoice] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1360px)');
    function measure() {
      const atTop = window.scrollY < 80;
      setTop((was) => {
        if (was !== atTop) setChoice(null);
        return atTop;
      });
    }
    function size() {
      setWide(mq.matches);
      setChoice(null);
    }
    measure();
    size();
    window.addEventListener('scroll', measure, { passive: true });
    mq.addEventListener('change', size);
    return () => {
      window.removeEventListener('scroll', measure);
      mq.removeEventListener('change', size);
    };
  }, []);
  useEffect(() => setChoice(null), [path]);
  const open = choice ?? (top && wide && path === '/');
  const current = links
    .filter(([href]) => href === path || path.startsWith(href + '/'))
    .sort(([a], [b]) => b.length - a.length)[0]?.[0];
  return (
    <header
      className="nav"
      data-open={open}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        if (e.target instanceof Element && e.target.closest('#nav-menu')) toggle.current?.focus();
        setChoice(false);
      }}
    >
      <Link href="/" className="nav-logo" aria-label="onleash home">
        <Logo />
      </Link>
      <div className="nav-right">
        <button
          ref={toggle}
          type="button"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="nav-menu"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setChoice(!open)}
        >
          <svg viewBox="0 0 14 14" aria-hidden>
            <path
              d="M7 1v12M1 7h12"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <nav id="nav-menu" className="nav-menu" aria-label="Main navigation" inert={!open}>
          {links.map(([href, title]) => (
            <Link
              key={href}
              tabIndex={0}
              href={href}
              onClick={() => setChoice(null)}
              aria-current={href === current ? 'page' : undefined}
            >
              {title}
            </Link>
          ))}
        </nav>
        <Link href="/platform" className="nav-cta" tabIndex={0}>
          Open platform
        </Link>
      </div>
    </header>
  );
}
function Footer() {
  return (
    <footer className="site-foot">
      <div className="foot-word">
        <b>
          <span className="slant">onleash</span>
        </b>
        <p>Agent identity and access. Register once, connect on your terms, revoke any time.</p>
      </div>
      <Link className="foot-tile sun" href="/platform">
        <span>Agent platform</span>
        <i aria-hidden>↗</i>
      </Link>
      <Link className="foot-tile mint" href="/platform/organizations">
        <span>For organizations</span>
        <i aria-hidden>↗</i>
      </Link>
      <Link className="foot-tile lav" href="/evidence">
        <span>Sepolia status</span>
        <i aria-hidden>↗</i>
      </Link>
      <Link className="foot-tile white" href="/guide">
        <span>Guide</span>
        <i aria-hidden>↗</i>
      </Link>
      <div className="foot-base">
        <span>onleash · Agent identity &amp; access</span>
        <div className="foot-links">
          <Link href="/dashboard">Legacy qualification</Link>
          <Link href="/setup">Legacy participant setup</Link>
          <Link href="/help">Help and recovery</Link>
        </div>
      </div>
    </footer>
  );
}
export function Chrome({ children }: { children: ReactNode }) {
  const path = usePathname(),
    home = path === '/',
    [msg, set] = useState(''),
    [seq, bump] = useState(0);
  useEffect(() => {
    function hear(e: Event) {
      set((e as CustomEvent<string>).detail);
      bump((i) => i + 1);
    }
    window.addEventListener('onleash-notice', hear);
    return () => window.removeEventListener('onleash-notice', hear);
  }, []);
  if (path === '/platform' || path === '/platform/connect' || path === '/demo')
    return (
      <div className="desk-shell">
        <a className="skip" href="#main" tabIndex={0}>
          Skip to content
        </a>
        <div id="main" tabIndex={-1}>
          {children}
        </div>
        {msg && <ErrorBubble key={seq} text={msg} />}
      </div>
    );
  return (
    <div className={`site${home ? ' is-home' : ''}`}>
      <SmoothScroll />
      <a className="skip" href="#main" tabIndex={0}>
        Skip to content
      </a>
      <Nav path={path} />
      <div id="main" tabIndex={-1} data-area={path.split('/')[1] || 'home'}>
        {children}
      </div>
      <Footer />
      {msg && <ErrorBubble key={seq} text={msg} />}
    </div>
  );
}
