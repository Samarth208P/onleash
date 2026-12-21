# Agent services

[Owner routes](index.ts) resolve the owner and agent ID before returning the profile, activity or metrics. Activity uses a 50-row cursor ordered by decision time and ID. Metrics use the full selected time window, independently of the loaded activity page.

Use 7 or 30 days, or explicit UTC timestamps from inclusive to exclusive. Success is succeeded divided by succeeded plus failed. With no resolved outcomes the rate is null. Cancellations stay separate. Unresolved actions and active connections describe current state. Cost is unavailable.

**Timing and failures.** Approval wait measures a comment proposal's creation through its first approval, grouped by approval time. Reads, rejected comments and repeat approvals do not add samples. Execution latency measures the first start through the terminal result, including retries, grouped by finish time. A result can finish in a later window than its approval. Both series report sample counts, median and p95 in milliseconds. A missing or reversed interval adds no timing sample. Empty percentiles are null. Resolved failures are classified as GitHub actions, summary mismatches, unavailable research or other research failures. Cancelled and unresolved work is separate. The failure breakdown returns counts only. Version comparisons accept the repo-summary-v1 task, readback-v1 evaluator and a numeric two- or three-part runtime version (or unknown). A historical row with other labels still contributes to outcome totals but cannot copy arbitrary text into the comparison table. Review this allowlist when adding an evaluator.

For a period export, pass the exact `from` and `to` returned by metrics to every `/export` page (500 rows per page, separately rate limited, four public export fields only), adding `cursor` after the first page. The separate `/activity` endpoint supports all dates when both bounds are omitted. The browser checks unique decision IDs and separate allowed and denied totals before saving. This detects count differences, repeated IDs and out-of-range timestamps. Equal-count substitutions may go undetected across requests. Files have a 20,000-decision limit to bound browser memory.

## Export consistency

Each page reads committed rows independently. The parts query records counts and a final ID per part in descending creation time and ID order. The browser validates the end ID of each selected part and rejects missing anchors or count mismatches. If a page fails, refresh the period and regenerate all parts together. Cancellation discards the unfinished file. A rate-limited page can retry once after the minute window.

For evidence-grade use, require stable membership throughout the export. Establish an immutable, authorized source snapshot and independently reconcile every exported ID and its fields against that snapshot across all parts. Retain the UTC bounds, source snapshot reference, counts and verification result with the approved evidence. Without a stable source and successful reconciliation, treat the files as operational reports only. The live browser export cannot certify historical membership on its own.

[Key rotation](rotation.ts) requires proof from both external keys. Reconnect after rotation. Pausing temporarily blocks use without removing grants.
