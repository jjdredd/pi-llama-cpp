/**
 * Estimates time remaining from a stream of percentage samples.
 *
 * llama-server's progress stream can jump between phases (download
 * percentages, then load stages), so a decreasing sample starts a new
 * measurement window instead of poisoning the average with an older phase.
 */
export class ProgressEstimator {
  private baselinePercentage = 0;
  private baselineTime: number;
  private lastPercentage = 0;

  constructor(startedAt: number = Date.now()) {
    this.baselineTime = startedAt;
  }

  /**
   * Records a sample and returns the estimated seconds left, or `null` when
   * there is not enough data yet (first sample, backwards jump, zero time).
   */
  update(percentage: number, now: number = Date.now()): number | null {
    if (!Number.isFinite(percentage)) return null;

    const current = Math.max(0, Math.min(100, percentage));
    if (current <= this.lastPercentage) {
      this.baselinePercentage = current;
      this.baselineTime = now;
      this.lastPercentage = current;
      return null;
    }

    const elapsed = Math.max(0, now - this.baselineTime);
    const gained = current - this.baselinePercentage;
    this.lastPercentage = current;

    const remaining = 100 - current;
    if (remaining <= 0) return 0;
    if (elapsed <= 0 || gained <= 0) return null;

    const etaMs = (remaining / gained) * elapsed;
    return Number.isFinite(etaMs) && etaMs >= 0 ? etaMs / 1000 : null;
  }
}
