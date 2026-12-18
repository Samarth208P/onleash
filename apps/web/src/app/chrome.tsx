'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useId, type ReactNode } from 'react';
import gsap from 'gsap';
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
  ['/', 'Home'],
  ['/platform', 'Agent platform'],
  ['/platform/organizations', 'For organizations'],
  ['/dashboard', 'Qualification'],
  ['/setup', 'Agent setup'],
  ['/evidence', 'Evidence'],
  ['/guide', 'Guide'],
] as const;
/** The strap-loop mark: a loop you hold (also the "o"), the lead, and the agent at its end. */
export function Logo() {
  return (
    <svg viewBox="5 27 101 61" aria-hidden>
      <path
        d="M18.44 71.56A22 22 0 0 1 34 34a22 22 0 0 1 0 44h37"
        fill="none"
        stroke="currentColor"
        strokeWidth="14"
        strokeLinecap="round"
      />
      <circle cx="96" cy="78" r="10" fill="currentColor" />
    </svg>
  );
}
/**
 * Floating navigation. On wide screens the menu is open at the top of the page and folds into the
 * plus button once the visitor scrolls; the button opens it again. On small screens it starts closed.
 */
function Nav({ path }: { path: string }) {
  const [top, setTop] = useState(true),
    [wide, setWide] = useState(false),
    [choice, setChoice] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 901px)');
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
  const open = choice ?? (top && wide);
  const current = links
    .filter(([href]) => href === path || (href !== '/' && path.startsWith(href + '/')))
    .sort(([a], [b]) => b.length - a.length)[0]?.[0];
  return (
    <header
      className="nav"
      data-open={open}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) setChoice(false);
      }}
    >
      <Link href="/" className="nav-logo" aria-label="onleash home">
        <Logo />
      </Link>
      <div className="nav-right">
        <button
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
        <Link href="/platform" className="nav-cta">
          Open platform
        </Link>
        <nav id="nav-menu" className="nav-menu" aria-label="Main navigation">
          {links.map(([href, title]) => (
            <Link
              key={href}
              href={href}
              onClick={() => setChoice(null)}
              aria-current={href === current ? 'page' : undefined}
            >
              {title}
            </Link>
          ))}
        </nav>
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
      <Link className="foot-tile mint" href="/dashboard">
        <span>Qualification</span>
        <i aria-hidden>↗</i>
      </Link>
      <Link className="foot-tile lav" href="/setup">
        <span>Agent setup</span>
        <i aria-hidden>↗</i>
      </Link>
      <Link className="foot-tile white" href="/guide">
        <span>Guide</span>
        <i aria-hidden>↗</i>
      </Link>
      <div className="foot-base">
        <span>onleash · Agent identity &amp; access</span>
        <span>Built for agents. Governed by you.</span>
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
  useEffect(() => {
    if (home || path === '/platform' || path === '/platform/connect' || path === '/demo') return;
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const main = document.getElementById('main');
      // App pages settle in after navigation instead of appearing at once.
      if (main)
        gsap.from(main.children, {
          autoAlpha: 0,
          y: 24,
          duration: 0.7,
          stagger: 0.06,
          ease: 'expo.out',
        });
    });
    return () => mm.revert();
  }, [path, home]);
  if (path === '/platform' || path === '/platform/connect' || path === '/demo')
    return (
      <div className="desk-shell">
        <a className="skip" href="#main">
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
      <a className="skip" href="#main">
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
