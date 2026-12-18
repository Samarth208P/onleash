import type { ReactNode } from 'react';
import './status.css';

export function State({
  tone,
  children,
}: {
  tone: 'ok' | 'wait' | 'busy' | 'blocked' | 'neutral';
  children: ReactNode;
}) {
  return (
    <span className="scope-state" data-tone={tone}>
      {children}
    </span>
  );
}

export function walletError(reason: unknown) {
  if (
    reason instanceof Error &&
    /user rejected|user denied|user cancel|4001|UserRejectedRequest/i.test(
      reason.name + ' ' + reason.message,
    )
  )
    return 'Signature declined. No access changed.';
  return 'Wallet unavailable. Check your connection.';
}

export function Effect({
  target,
  children,
  kind = 'Offchain · No gas',
}: {
  target: string;
  children: ReactNode;
  kind?: string;
}) {
  return (
    <div className="scope-effect">
      <strong>{target}</strong>
      <State tone="neutral">{kind}</State>
      <p>{children}</p>
    </div>
  );
}
