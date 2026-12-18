'use client';
import { Rise } from '../rise';
import { useRouter } from 'next/navigation';
import { Info, notify } from '../chrome';
export default function Setup() {
  const router = useRouter();
  return (
    <main className="work">
      <section className="band">
        <span className="chip">Participant</span>
        <h1>
          <Rise>Set up your agent.</Rise>
        </h1>
        <p className="intro">Open the private invitation from your organizer.</p>
      </section>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          const raw = String(new FormData(e.currentTarget).get('link')).trim();
          const m = /^(?:https?:\/\/[^/?#]+)?(?:\/participant\/)?([A-Za-z0-9_-]{43})$/.exec(raw);
          if (!m) {
            notify('Enter the full setup link or its 43-character token.');
            return;
          }
          router.push('/participant/' + m[1]);
        }}
      >
        <label htmlFor="link">Setup link</label>
        <Info label="About setup links">
          Your organizer receives this private link when they create the request. It expires after
          at most one hour.
        </Info>
        <div className="field">
          <input
            type="text"
            id="link"
            name="link"
            required
            autoComplete="off"
            placeholder="Paste your invitation"
          />
        </div>
        <button className="btn black">Review setup request →</button>
      </form>
    </main>
  );
}
