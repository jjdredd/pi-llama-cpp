/**
 * Estimates time remaining from a stream of percentage samples.
 *
 * llama-server reports progress per stage, with each stage running from 0% to
 * 100%. A new stage therefore restarts the estimate; within a stage, only a
 * genuinely forward sample updates the rate. Duplicate or slightly
 * regressing samples (rounding plateaus, mmap noise) keep the last estimate
 * rather than flashing an unknown ETA.
 */

/** Percentage points below the high-water mark that count as noise. */
const REGRESSION_THRESHOLD = 2;

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export class ProgressEstimator {
  private baselinePercentage = 0;
  private baselineTime: number;
  private highWater = 0;
  private stage: string | undefined;
  private hasStage = false;
  private lastEta: number | null = null;
  private lastEtaAt = 0;

  constructor(startedAt: number = Date.now()) {
    this.baselineTime = startedAt;
  }

  /**
   * Records a sample and returns the estimated seconds left for the current
   * stage, or `null` when there is not enough data yet. `null` is returned at
   * the start of each new stage and until its first forward sample; within a
   * stage the previous estimate is held (decayed by elapsed time) instead.
   *
   * `options` accepts either a timestamp (legacy) or `{ now, stage }`.
   */
  update(
    percentage: number,
    options: { now?: number; stage?: string } | number = {},
  ): number | null {
    const now =
      typeof options === "number" ? options : (options.now ?? Date.now());
    const stage = typeof options === "number" ? undefined : options.stage;

    if (!Number.isFinite(now)) return this.heldEta(Date.now());
    if (!Number.isFinite(percentage)) return this.heldEta(now);

    const current = clamp(percentage, 0, 100);

    if (stage !== undefined) {
      if (this.hasStage && stage !== this.stage) {
        // Genuine stage boundary: start a fresh window and clear the previous
        // estimate. The next forward sample in this stage produces a new ETA.
        this.baselinePercentage = current;
        this.baselineTime = now;
        this.highWater = current;
        this.stage = stage;
        this.lastEta = null;
        this.lastEtaAt = 0;
        return null;
      }
      if (!this.hasStage) {
        this.hasStage = true;
        this.stage = stage;
      }
    }

    if (current <= this.highWater) {
      if (current < this.highWater - REGRESSION_THRESHOLD) {
        // A real regression within the stage: restart the window for the
        // next forward sample, but keep the current estimate on screen.
        this.baselinePercentage = current;
        this.baselineTime = now;
        this.highWater = current;
      }
      return this.heldEta(now);
    }

    const elapsed = Math.max(0, now - this.baselineTime);
    const gained = current - this.baselinePercentage;
    this.highWater = current;

    const remaining = 100 - current;
    if (remaining <= 0) {
      this.lastEta = 0;
      this.lastEtaAt = now;
      return 0;
    }
    if (elapsed <= 0 || gained <= 0) return this.heldEta(now);

    const etaMs = (remaining / gained) * elapsed;
    if (!Number.isFinite(etaMs) || etaMs < 0) return this.heldEta(now);

    this.lastEta = etaMs / 1000;
    this.lastEtaAt = now;
    return this.lastEta;
  }

  /** Last estimate, discounted for the time elapsed since it was computed. */
  private heldEta(now: number): number | null {
    if (this.lastEta === null) return null;
    const elapsed = Math.max(0, now - this.lastEtaAt) / 1000;
    return Math.max(0, this.lastEta - elapsed);
  }
}
