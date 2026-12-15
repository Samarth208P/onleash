'use client';
import { useState } from 'react';
import { useAccount, useConnect, useSignMessage } from 'wagmi';
import { WalletProviders } from './wallet';
import { withdrawConsent, withdrawalStatement } from './actions';

function Withdrawal({ token }: { token: string }) {
  const [statement, setStatement] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false);
  const { isConnected } = useAccount();
  const { connectAsync, connectors } = useConnect();
  const { signMessageAsync } = useSignMessage();
  async function act() {
    setBusy(true);
    setStatus('');
    try {
      if (!statement) {
        const result = await withdrawalStatement(token);
        if (result.ok) setStatement(result.data.revocation_statement);
        else setStatus(result.message);
      } else {
        if (!isConnected) {
          const connector = connectors[0];
          if (!connector) throw Error('Wallet unavailable');
          await connectAsync({ connector });
        }
        const result = await withdrawConsent(
          token,
          statement,
          await signMessageAsync({ message: statement }),
        );
        setStatus(result.ok ? 'Consent withdrawn.' : result.message);
        setStatement('');
      }
    } catch {
      setStatus('Withdrawal was not confirmed. Review it again with the original operator wallet.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="card">
      <summary>Withdraw consent from an earlier request</summary>
      <p>The original operator can sign a withdrawal until the request deadline.</p>
      {statement && <pre className="whitespace-pre-wrap break-all">{statement}</pre>}
      <button className="btn" disabled={busy} onClick={act}>
        {statement ? 'Sign withdrawal' : 'Review withdrawal'}
      </button>
      {status && <p role="status">{status}</p>}
    </details>
  );
}
export function ExpiredLinkWithdrawal({ token }: { token: string }) {
  return (
    <WalletProviders>
      <Withdrawal token={token} />
    </WalletProviders>
  );
}
