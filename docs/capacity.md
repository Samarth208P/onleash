# Forecast monthly capacity

Run `node scripts/forecast.mjs docs/capacity.example.json` to check the [synthetic example](capacity.example.json). The projected worker usage is 3,000 of 4,000 seconds (75%). All sample allowances are fictional. The command reads one file locally and makes no service changes.

For an operational review, copy the example outside the repository. Use only aggregate readings from [local operations](local-operations.md) and the relevant provider dashboards. Keep identifiers, log lines and credentials out of the file.

- Use a single billing period of 28–31 days and set `days` to the number of completed days since it began. For different reset dates, calculate each resource against its own period and reconcile missing entries manually.
- Enter each approved allowance in the indicated unit. For counters, use cumulative consumption since the period began. The projection scales it by the ratio of period length to elapsed days.
- For database and backup storage, enter the opening size as `start` and today's size as `observed`. Only positive net growth is extrapolated. Check scheduled retention changes and unusual peaks separately.
- Leave an unknown resource out or use null. Missing readings and projections at or above 100% exit with status 1. Invalid data also fails. A partial maximum is a lower bound. Never use it to relax limits.
- Review projected units over allowance against current supplier pricing and any spending approval. The report makes no assumptions about tariffs and cannot enable paid usage. Daily workspace quotas and provider rate windows still apply independently.

## Apply the [capacity policy](DECISIONS.md)

Record the review time, period, limiting resource and rounded-up percentage. Set `ONLEASH_CAPACITY_PERCENT` on every API replica to the report's highest percentage and restart through the normal deployment process. This step is manual. Check the public `GET /v1/platform/capabilities` response after each change.

| Percentage | State | Effect |
| --- | --- | --- |
| Below 50 | normal | Standard admission |
| 50 to below 75 | review | Check the limiting resource and growth trend |
| 75 to below 90 | reduced | Pause new research jobs |
| 90 or more | limited | Also pause new accounts, organizations, agents and action proposals |

Existing work can drain. Existing sign-in, review, denial and revocation remain available. Clients can retrieve work with the original idempotency key. A malformed nonempty value selects limited mode. Blank means unmeasured and leaves admission open for local development. Before reducing restrictions, obtain a complete fresh reading and verify the resulting state. Repeat daily and after unexpected spikes.
