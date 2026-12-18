# Agent services

[Owner routes](index.ts) resolve the owner and agent ID before returning the profile, activity or metrics. Activity uses a 50-row cursor ordered by decision time and ID. Metrics use the full selected time window, independently of the loaded activity page.

Use 7 or 30 days, or explicit UTC timestamps from inclusive to exclusive. Success is succeeded divided by succeeded plus failed. With no resolved outcomes the rate is null. Cancellations stay separate. Unresolved actions and active connections describe current state. Cost is unavailable.

For a period export, pass the exact `from` and `to` returned by metrics to every activity page, adding `cursor` after the first page. Omitting both bounds returns all dates. The browser checks unique decision IDs and separate allowed and denied totals before saving. This detects missing rows and count changes across requests without holding a database snapshot open.

[Key rotation](rotation.ts) requires proof from both external keys. Reconnect after rotation. Pausing temporarily blocks use without removing grants.
