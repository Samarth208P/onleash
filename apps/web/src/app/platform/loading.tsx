'use client';
import { usePathname } from 'next/navigation';
import { Waiting } from '../../features/agents/waiting';

/** Shown the moment a platform link is clicked, while its page is still on the way. */
export default function Loading() {
  const path = usePathname();
  if (path === '/platform' || path === '/platform/connect')
    return (
      <main className="platform desk">
        <div className="desk-body">
          <Waiting label="Opening your workspace…" tall />
        </div>
      </main>
    );
  return (
    <main className="platform organization-setup">
      <Waiting label="Loading…" tall />
    </main>
  );
}
