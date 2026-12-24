import type { ReactNode } from 'react';

export const metadata = {
  title: 'Guided demo',
  description: 'Review a sample agent request, approve it and revoke access. No sign-in needed.',
};
export default function DemoLayout({ children }: { children: ReactNode }) {
  return children;
}
