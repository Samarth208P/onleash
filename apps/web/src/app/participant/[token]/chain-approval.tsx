'use client';

import { useEffect, useState } from 'react';
import { useAccount } from 'wagmi';
import type { EIP1193Provider } from 'viem';
import type { Purpose, ApprovalPlan } from '@/lib/participant/approval-schema';
import { ApprovalDetails, approvalTime } from './approval-details';
import './approval.css';
import { previewApproval, acceptChainApproval } from './chain-actions';

export function ChainApproval({
  token,
  purpose,
  requestId,
  address,
}: {
  token: string;
  purpose: Purpose;
  requestId: string;
  address: string | undefined;
}) {
  const { connector } = useAccount();
  const [plan, setPlan] = useState<ApprovalPlan>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const deadline = plan ? Number(plan.typed_data.message.expiresAt) * 1000 : 0;
  useEffect(() => {
    if (!plan) return;
    const expire = () => {
      if (Date.now() < deadline) return;
      setPlan(undefined);
      setMessage(
        plan.accepted
          ? 'The approval window closed. Your signature was recorded. Check with the organizer before signing again. An applied transaction remains on Sepolia.'
          : 'This preview expired. Review it again before signing.',
      );
    };
    const timer = setTimeout(expire, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', expire);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', expire);
    };
  }, [plan, deadline]);
  async function review() {
    setBusy(true);
    setPlan(undefined);
    setMessage('');
    try {
      const r = await previewApproval(token, purpose);
      if (!r.ok) {
        setMessage(r.message);
        return;
      }
      const data = r.data.typed_data;
      if (
        r.data.purpose !== purpose ||
        data.primaryType !==
          (purpose === 'publication' ? 'PublicationApproval' : 'AccountPolicyApproval') ||
        data.message.requestId !== requestId ||
        data.message.operator.toLowerCase() !== address?.toLowerCase()
      ) {
        setMessage('Use the operator wallet that consented to this request.');
        return;
      }
      setPlan(r.data);
    } catch {
      setMessage('The approval preview is unavailable.');
    } finally {
      setBusy(false);
    }
  }
  async function sign() {
    if (!plan || !connector || !address || plan.accepted) return;
    setBusy(true);
    setMessage('');
    try {
      if (deadline <= Date.now()) {
        setPlan(undefined);
        setMessage('This preview expired. Review it again.');
        return;
      }
      const provider = (await connector.getProvider()) as EIP1193Provider;
      const signature = await provider.request({
        method: 'eth_signTypedData_v4',
        params: [address as `0x${string}`, JSON.stringify(plan.typed_data)],
      });
      if (Date.now() >= deadline) {
        setPlan(undefined);
        setMessage('The preview expired while the wallet was open. Review it again.');
        return;
      }
      const result = await acceptChainApproval(token, purpose, signature);
      if (result.ok) setPlan({ ...plan, accepted: true });
      else {
        setPlan(undefined);
        setMessage(result.message);
      }
    } catch {
      setPlan(undefined);
      setMessage('Approval was not confirmed. Review again to check its status.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card approval-card">
      <span className="eyebrow">Ethereum Sepolia · Test network</span>
      <h2>
        {purpose === 'publication' ? 'Publish agent identity' : 'Approve account permissions'}
      </h2>
      <p>
        {purpose === 'publication'
          ? 'Check the public name and who can publish the identity.'
          : 'Check which account can submit a receipt, where it goes and when permission ends.'}{' '}
        Signing records approval. The organizer must apply it in a separate transaction.
      </p>
      <div className="approval-tip">
        Wallet addresses, roles and transaction times can be linked permanently. Your runtime URL
        and research stay off-chain.{' '}
        <a href="/evidence#privacy" target="_blank" rel="noreferrer noopener">
          Privacy and withdrawal rules ↗
        </a>
      </div>
      {!address && <p>Connect the wallet that signed consent to review this step.</p>}
      <button type="button" className="btn" disabled={busy || !address} onClick={review}>
        {busy && !plan ? 'Loading details…' : 'Review details'}
      </button>
      {plan && (
        <>
          <ApprovalDetails plan={plan} />
          {plan.accepted ? (
            <div className="approval-confirmed">
              <strong role="status">Signature recorded.</strong>
              <p>
                The organizer can use this approval until <strong>{approvalTime(deadline)}</strong>.
                Ask them to confirm the transaction and refresh the checks. The receiving portal
                decides access separately.
              </p>
            </div>
          ) : (
            <>
              <p>
                Sign before <strong>{approvalTime(deadline)}</strong>. Check that the wallet shows
                Sepolia and the same operator.
              </p>
              <button
                type="button"
                className="btn black"
                disabled={busy || !connector || !address}
                onClick={sign}
              >
                {busy ? 'Confirming approval…' : 'Sign this approval'}
              </button>
            </>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
