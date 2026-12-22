'use client';
import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { Draggable } from 'gsap/Draggable';
import { InertiaPlugin } from 'gsap/InertiaPlugin';
import { Logo } from '../../app/chrome';
import './desk.css';

const themeKey = 'onleash.workspaceTheme';

function WorkspaceTheme() {
  const control = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    function sync() {
      try {
        const value = localStorage.getItem(themeKey);
        if (control.current)
          control.current.value = value === 'dark' || value === 'light' ? value : 'system';
      } catch {
        // The native control still works when browser storage is disabled.
      }
    }
    sync();
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  return (
    <label className="desk-theme">
      <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
        <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 2a8 8 0 0 0 0 16Z" fill="currentColor" />
      </svg>
      <select
        aria-label="Workspace theme"
        title="Workspace theme"
        ref={control}
        defaultValue="system"
        onChange={(event) => {
          try {
            localStorage.setItem(themeKey, event.currentTarget.value);
          } catch {
            // CSS follows the selection for this page even without persistence.
          }
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}

export function DeskBar({ children }: { children: ReactNode }) {
  return (
    <header className="desk-bar">
      <Link aria-label="onleash home" href="/" className="desk-brand">
        <Logo />
        onleash
      </Link>
      <div>
        {children}
        <WorkspaceTheme />
        <Link href="/guide">Guide ↗</Link>
      </div>
    </header>
  );
}
const icons = ['agent', 'agent', 'pass', 'leash-hero', 'shield', 'pass'];

export function Scene({ section }: { section?: number }) {
  const scene = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = scene.current;
    if (!root || section !== undefined) return;
    gsap.registerPlugin(Draggable, InertiaPlugin);
    const media = gsap.matchMedia();
    media.add(
      '(prefers-reduced-motion: no-preference) and (pointer: fine) and (min-width: 761px)',
      () => {
        const pieces = root.querySelectorAll<HTMLElement>('.desk-piece');
        const drags = Draggable.create(pieces, {
          type: 'x,y',
          bounds: root,
          inertia: true,
          edgeResistance: 0.8,
          onPress() {
            this.target.classList.add('held');
          },
          onRelease() {
            this.target.classList.remove('held');
          },
        });
        const resize = new ResizeObserver(() => drags.forEach((d) => d.applyBounds(root)));
        resize.observe(root);
        return () => {
          resize.disconnect();
          drags.forEach((d) => d.kill());
          pieces.forEach((el) => {
            el.classList.remove('held');
            el.removeAttribute('style');
          });
        };
      },
    );
    return () => media.revert();
  }, [section]);
  const paired = !section;
  return (
    <div className={'desk-art' + (paired ? '' : ' single')} aria-hidden="true" ref={scene}>
      {paired && (
        <span className="desk-piece desk-lead">
          <img src="/art/leash-hero.webp" alt="" draggable={false} />
        </span>
      )}
      <span className="desk-piece desk-bot">
        <img src={'/art/' + (icons[section ?? 0] ?? 'agent') + '.webp'} alt="" draggable={false} />
      </span>
    </div>
  );
}
