import type { ReactNode } from 'react';
import Link from 'next/link';
import './platform.css';
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      {process.env.ONLEASH_REGISTRATION_OPEN === 'false' && (
        <aside className="registration-notice">
          New registrations are closed. <Link href="/demo">Try Scout without signing in →</Link>
        </aside>
      )}
      {process.env.ONLEASH_PUBLIC_TRIAL === 'true' &&
        process.env.ONLEASH_REGISTRATION_OPEN === 'true' && (
          <aside className="registration-notice">
            Public preview · Use test data only. Review each GitHub action before approval.{' '}
            <Link href="/demo">Try Scout with sample data →</Link>
          </aside>
        )}
      {children}
    </>
  );
}
