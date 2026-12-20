import { describe, expect, it } from "vitest";
import {
  formatEta,
  formatProgressBar,
  loadingModelProgress,
} from "../../src/ui/notifyMessages";
import { ProgressEstimator } from "../../src/utils/progress";

describe("formatProgressBar", () => {
  it("renders empty, full, and shaded-transition bars", () => {
    expect(formatProgressBar(0)).toBe("░".repeat(20));
    expect(formatProgressBar(100)).toBe("█".repeat(20));
    expect(formatProgressBar(50)).toBe("█".repeat(10) + "░".repeat(10));
    // 67% of 20 cells = 13.4 cells => 13 full blocks + 3/8 shade (▒) + 6 empty.
    expect(formatProgressBar(67)).toBe("█".repeat(13) + "▒" + "░".repeat(6));
    // 99% => 19 full blocks + 7/8 shade (▓), still exactly 20 cells.
    expect(formatProgressBar(99)).toBe("█".repeat(19) + "▓");
    // 1% => the lightest shade, indistinguishable from the empty track.
    expect(formatProgressBar(1)).toBe("░".repeat(20));
  });

  it("always renders exactly the requested width", () => {
    for (const value of [0, 1, 37, 50, 67, 99, 100]) {
      expect(formatProgressBar(value, 12)).toHaveLength(12);
    }
    expect(formatProgressBar(50, 1)).toBe("▒");
    expect(formatProgressBar(50, 0)).toBe("");
  });

  it("clamps out-of-range and non-finite percentages", () => {
    expect(formatProgressBar(150)).toBe("█".repeat(20));
    expect(formatProgressBar(-10)).toBe("░".repeat(20));
    expect(formatProgressBar(Number.NaN)).toBe("░".repeat(20));
  });
});

describe("formatEta", () => {
  it("formats seconds, minutes, and hours", () => {
    expect(formatEta(0)).toBe("ETA ~0s");
    expect(formatEta(3.2)).toBe("ETA ~4s");
    expect(formatEta(90)).toBe("ETA ~1m 30s");
    expect(formatEta(3720)).toBe("ETA ~1h 2m");
  });

  it("shows a placeholder when unknown", () => {
    expect(formatEta(null)).toBe("ETA --");
    expect(formatEta(undefined)).toBe("ETA --");
    expect(formatEta(Number.NaN)).toBe("ETA --");
    expect(formatEta(-1)).toBe("ETA --");
  });
});

describe("loadingModelProgress", () => {
  it("renders the bar, percentage, stage, and ETA", () => {
    expect(loadingModelProgress("model-b", 50, "text_model", 3)).toBe(
      `Loading model-b... ${"█".repeat(10)}${"░".repeat(10)} 50% (text_model) · ETA ~3s`,
    );
  });

  it("omits the stage and uses a placeholder ETA when unknown", () => {
    expect(loadingModelProgress("model-b", 67)).toBe(
      `Loading model-b... ${"█".repeat(13)}▒${"░".repeat(6)} 67% · ETA --`,
    );
  });
});

describe("ProgressEstimator", () => {
  it("estimates remaining time from elapsed time and progress gained", () => {
    const estimator = new ProgressEstimator(1000);
    // 25% in 4s => 75% remaining at the same rate => 12s.
    expect(estimator.update(25, 5000)).toBeCloseTo(12);
    // 50% at 8s => still 8s remaining (same rate).
    expect(estimator.update(50, 9000)).toBeCloseTo(8);
  });

  it("returns null until time has elapsed", () => {
    expect(new ProgressEstimator(1000).update(50, 1000)).toBeNull();
  });

  it("starts a new measurement window when progress goes backwards", () => {
    const estimator = new ProgressEstimator(0);
    expect(estimator.update(50, 10000)).toBeCloseTo(10);
    expect(estimator.update(20, 11000)).toBeNull();
    // From 20% at 11s to 30% at 13s: 70% remaining at that rate => 14s.
    expect(estimator.update(30, 13000)).toBeCloseTo(14);
  });

  it("reports zero at completion", () => {
    const estimator = new ProgressEstimator(0);
    estimator.update(50, 1000);
    expect(estimator.update(100, 2000)).toBe(0);
  });
});
