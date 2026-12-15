'use client';
import { useState } from 'react';
import { inspectResult } from './verify';
export default function Portal() {
  const [raw, setRaw] = useState(''),
    [busy, wait] = useState(false),
    [message, set] = useState(''),
    [result, show] = useState<null | {
      admission: string;
      reference: string;
      expires: string;
      run: string;
    }>(null);
  return (
    <main className="portal">
      <header>
        onleash <span>Receiving portal</span>
      </header>
      <section>
        <p>Research agent admission</p>
        <h1>Inspect the evidence.</h1>
        <p>Check a signed result against the organization and request you expected.</p>
      </section>
      <form
        onChange={() => show(null)}
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          show(null);
          set('');
          const f = new FormData(e.currentTarget);
          try {
            const r = await inspectResult(
              raw,
              String(f.get('org')).trim(),
              String(f.get('req')).trim(),
            );
            if (r.ok) show(r.data);
            else set(r.error);
          } catch {
            set('Could not reach the verifier. Try again.');
          } finally {
            wait(false);
          }
        }}
      >
        <label>
          Expected organization ID
          <input required name="org" />
        </label>
        <label>
          Expected request ID
          <input required name="req" />
        </label>
        <label>
          Signed report file
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > 280000) {
                set('Choose a JSON file below 280 KB.');
                return;
              }
              try {
                setRaw(await file.text());
              } catch {
                set('The file could not be read.');
              }
            }}
          />
        </label>
        <label>
          Signed envelope
          <textarea
            maxLength={280000}
            required
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="Paste JSON or select a report file"
          />
        </label>
        <button disabled={busy}>{busy ? 'Verifying…' : 'Verify signed result →'}</button>
      </form>
      {result && (
        <aside role="status">
          <h2>Report signature verified</h2>
          <p>{result.admission}</p>
          <p>{result.reference}</p>
          <p>Valid until {result.expires}</p>
          <p>Run {result.run}</p>
        </aside>
      )}
      {message && (
        <div className="alert" role="alert">
          {message}
          <button onClick={() => set('')} aria-label="Dismiss notification">
            ×
          </button>
        </div>
      )}
    </main>
  );
}
