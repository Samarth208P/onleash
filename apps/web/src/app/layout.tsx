import type { ReactNode } from 'react';
import { Chrome } from './chrome';
import '@fontsource/anton/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import './globals.css';
import './scout.css';
import './motion.css';
import './site.css';
export const metadata = {
  title: {
    default: 'onleash · AI agent authentication and access control',
    template: '%s · onleash',
  },
  description:
    'Let users connect AI agents to your product. Define permissions, check each request and give users control over access.',
  referrer: 'no-referrer' as const,
  openGraph: { type: 'website' as const, siteName: 'onleash' },
  twitter: { card: 'summary_large_image' as const },
};
export const viewport = { themeColor: '#000000' };
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Chrome>{children}</Chrome>
      </body>
    </html>
  );
}
