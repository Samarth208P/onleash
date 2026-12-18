'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '../../app/chrome';
import './desk.css';

export function DeskBar({ children }: { children: ReactNode }) {
  return (
    <header className="desk-bar">
      <Link aria-label="onleash home" href="/" className="desk-brand">
        <Logo />
        onleash
      </Link>
      <div>
        {children}
        <Link href="/guide">Guide ↗</Link>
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
