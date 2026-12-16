'use client';
import Link from 'next/link';
import { useState, useEffect, type ReactNode } from 'react';
import { Logo } from '../../app/chrome';
import './desk.css';

export function useAppearance() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)').matches;
    try {
      setDark((localStorage.getItem('onleash-theme') ?? (system ? 'dark' : 'light')) === 'dark');
    } catch {
      setDark(system);
    }
  }, []);
  function toggle() {
    setDark(!dark);
    try {
      localStorage.setItem('onleash-theme', dark ? 'light' : 'dark');
    } catch {
      /* Session only */
    }
  }
  return { dark, toggle };
}

export function DeskBar({
  dark,
  toggle,
  children,
}: {
  dark: boolean;
  toggle: () => void;
  children: ReactNode;
}) {
  return (
    <header className="desk-bar">
      <Link aria-label="onleash home" href="/" className="desk-brand">
        <Logo />
        onleash
      </Link>
      <div>
        {children}
        <Link href="/guide">Guide ↗</Link>
        <button
          className="desk-tone"
          aria-label={dark ? 'Light theme' : 'Dark theme'}
          onClick={toggle}
        >
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            {dark ? (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
              </>
            ) : (
              <path d="M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z" />
            )}
          </svg>
        </button>
      </div>
    </header>
  );
}
export function Scene() {
  return (
    <div className="desk-art" aria-hidden="true">
      <img src="/art/leash-hero.webp" alt="" className="desk-lead" />
      <img src="/art/agent.webp" alt="" className="desk-bot" />
    </div>
  );
}
