'use client';

import { useState } from 'react';
import { loadUsageTrends } from './actions';

type Days = Awaited<ReturnType<typeof loadUsageTrends>>;
const metrics = {
  all: 'All executions',
  reads: 'Repository reads',
  comments: 'Comments',
  research: 'Research jobs',
};
type Metric = keyof typeof metrics;

const dateLabel = new Intl.DateTimeFormat('en', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

function DailyUsage({ days }: { days: Days }) {
  const [metric, setMetric] = useState<Metric>('all');
  const rows = days.map((day) => ({
    ...day,
    value: metric === 'all' ? day.reads + day.comments + day.research : day[metric],
  }));
  const peak = Math.max(...rows.map((row) => row.value));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return (
    <div className="usage-trends">
      <div className="platform-tabs" role="group" aria-label="Execution type">
        {(Object.keys(metrics) as Metric[]).map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={metric === item}
            onClick={() => setMetric(item)}
          >
            {metrics[item]}
          </button>
        ))}
      </div>
      <p role="status">
        <strong>{metrics[metric]}</strong> · {total} across {days.length}{' '}
        {days.length === 1 ? 'day' : 'days'} (UTC)
      </p>
      <ol aria-label={metrics[metric]}>
        {rows.map(({ date, partial, value }, index) => (
          <li key={date}>
            <time dateTime={date}>
              {dateLabel.format(new Date(date + 'T00:00:00Z'))}
              {partial && <small>{index === rows.length - 1 ? 'So far' : 'Opened'}</small>}
            </time>
            <span className="usage-track" aria-hidden="true">
              <span style={{ width: peak ? (value / peak) * 100 + '%' : '0%' }} />
            </span>
            <strong>{value}</strong>
          </li>
        ))}
      </ol>
      <p>
        {peak === 0 && 'No matching executions in this period. '}
        Each operation counts once when it uses quota, even if it retries or fails. Bars scale to
        the busiest day shown.
      </p>
    </div>
  );
}

export function UsageTrends({ workspace }: { workspace: string }) {
  const [days, setDays] = useState<Days>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load() {
    setLoading(true);
    setFailed(false);
    setDays(undefined);
    try {
      setDays(await loadUsageTrends(workspace));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="usage-history">
      <div className="platform-actions">
        <button
          type="button"
          className="btn small steady"
          disabled={loading}
          aria-expanded={!!days}
          onClick={() => (days ? setDays(undefined) : void load())}
        >
          {loading
            ? 'Loading usage…'
            : days
              ? 'Hide usage trends'
              : failed
                ? 'Retry usage trends'
                : 'View last 7 days'}
        </button>
        {days && (
          <button type="button" className="btn small steady" onClick={() => void load()}>
            Refresh trends
          </button>
        )}
      </div>
      {failed && (
        <p role="alert">
          Couldn’t load usage. Refresh the workspace to check your access, then try again.
        </p>
      )}
      {days && <DailyUsage days={days} />}
    </div>
  );
}
