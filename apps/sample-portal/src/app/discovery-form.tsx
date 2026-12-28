'use client';
import { useState } from 'react';
import { discover } from './discover';

export function DiscoveryForm() {
  const [result, setResult] = useState<Awaited<ReturnType<typeof discover>>>();
  const [busy, setBusy] = useState(false);
  return (
    <form
      onChange={() => setResult(undefined)}
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setBusy(true);
        setResult(undefined);
        try {
          setResult(
            await discover(
              String(data.get('name')).trim(),
              String(data.get('request')).trim(),
              String(data.get('digest')).trim(),
            ),
          );
        } catch {
          setResult({ ok: false, error: 'The portal could not reach the verifier.' });
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>
        <legend>
          <strong>Discover an agent on Sepolia</strong>
        </legend>
        <p>
          Read-only lookup. The network provider can see queries for public names. Keep private
          reports and proof data out of this form.
        </p>
        <label>
          ENS name
          <input name="name" required maxLength={255} placeholder="agent-….onleash.eth" />
        </label>
        <details>
          <summary>Check a legacy public receipt</summary>
          <p>
            For private identities, verify the signed report instead. Enter only legacy public
            values here.
          </p>
          <label>
            Request ID
            <input name="request" maxLength={36} />
          </label>
          <label>
            Expected result hash
            <input name="digest" maxLength={66} placeholder="0x…" />
          </label>
        </details>
        <button>{busy ? 'Reading Sepolia…' : 'Look up agent'}</button>
      </fieldset>
      {result && (
        <aside role="status">
          {result.ok ? (
            <>
              <h2>{result.result.name}</h2>
              <p>
                Identity verified at Sepolia block {result.result.block}. This lookup grants no
                access.
              </p>
              <p>ERC-8004 token {result.result.token}</p>
              <p>Owner {result.result.owner}</p>
              {result.result.endpoint ? (
                <p>Endpoint {result.result.endpoint}</p>
              ) : (
                <p>Private endpoint. Use the signed report to verify this agent.</p>
              )}
              {result.result.account && <p>Declared governed account {result.result.account}</p>}
              {'policy' in result.result && (
                <>
                  <p>
                    {result.result.policy === 'verified'
                      ? 'Account restrictions matched at this block.'
                      : result.result.policy === 'unavailable'
                        ? 'Account checks are unavailable. Retry the lookup.'
                        : 'Account restrictions did not match. Check the policy with the operator.'}
                  </p>
                  <p>{result.result.receipt}</p>
                </>
              )}
            </>
          ) : (
            result.error
          )}
        </aside>
      )}
    </form>
  );
}
