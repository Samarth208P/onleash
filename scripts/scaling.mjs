// A load tier is usable only if every repeat and every lower tier met the objectives.
// Never extrapolate throughput from a short burst or average away a failed run.
function integer(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum)
    throw Error('Invalid scaling measurement or objective');
  return value;
}

export function scalingReview(report, input) {
  if (!report.complete || typeof report.reconciled !== 'boolean')
    throw Error('Scaling review requires daily reconciliation');
  if (!Array.isArray(input?.tiers) || !input.tiers.length)
    throw Error('Expected measured load tiers');

  const { objectives, recovery, tiers } = input;
  const peak = integer(input.peakPerMinute, 1);
  const limits = {
    durationSeconds: integer(objectives?.durationSeconds, 60),
    receiptP95Ms: integer(objectives?.receiptP95Ms, 1),
    drainMs: integer(objectives?.drainMs, 1),
    restoreSeconds: integer(objectives?.restoreSeconds, 1),
    dataLossSeconds: integer(objectives?.dataLossSeconds),
  };
  const restoreSeconds = integer(recovery?.restoreSeconds);
  const dataLossSeconds = integer(recovery?.dataLossSeconds);
  const triggers = [];
  if (!report.reconciled) triggers.push('reconcile_usage');
  if (restoreSeconds > limits.restoreSeconds) triggers.push('restore_time_exceeded');
  if (dataLossSeconds > limits.dataLossSeconds) triggers.push('data_loss_exceeded');

  let previous = 0;
  let supported = 0;
  const measurements = tiers.map((tier) => {
    const rate = integer(tier?.perMinute, 1);
    if (rate <= previous || !Array.isArray(tier.runs) || tier.runs.length < 2)
      throw Error('Expected ascending load tiers with repeated measurements');
    const failures = new Set();
    for (const run of tier.runs) {
      const duration = integer(run?.durationSeconds, 1);
      const completed = integer(run.completed);
      // Compare exact rates without rounding a near miss up to the target.
      if (BigInt(completed) * 60n < BigInt(rate) * BigInt(duration)) failures.add('throughput');
      if (duration < limits.durationSeconds) failures.add('duration');
      if (integer(run.errors)) failures.add('errors');
      if (integer(run.receiptP95Ms) > limits.receiptP95Ms) failures.add('latency');
      if (integer(run.drainMs) > limits.drainMs) failures.add('drain');
    }
    if (supported === previous && !failures.size) supported = rate;
    previous = rate;
    return { perMinute: rate, repeats: tier.runs.length, failures: [...failures] };
  });
  if (peak > supported) triggers.push('peak_above_measured_limit');

  const risks = [];
  for (const [resource, { percent, headroom, overage }] of Object.entries(report.resources)) {
    if (percent < 50) continue;
    const action = percent >= 90 ? 'limited' : percent >= 75 ? 'reduced' : 'review';
    risks.push({ resource, action, percent, headroom, overage });
  }
  if (report.percent >= 75) triggers.push('reduce_load');
  if (report.percent >= 100) triggers.push('allowance_exhausted');
  return {
    objectives: limits,
    recovery: { restoreSeconds, dataLossSeconds },
    peakPerMinute: peak,
    measuredLimitPerMinute: supported,
    marginPerMinute: supported - peak,
    measurements,
    risks,
    triggers,
    decision: triggers.length ? 'hold' : risks.length ? 'review' : 'within_targets',
  };
}
