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

  it("holds the estimate through duplicate and slightly regressing samples", () => {
    const estimator = new ProgressEstimator(0);
    expect(
      estimator.update(10, { now: 1000, stage: "text_model" }),
    ).toBeCloseTo(9);
    // Same percentage: hold the previous estimate, discounted by 200ms.
    expect(
      estimator.update(10, { now: 1200, stage: "text_model" }),
    ).toBeCloseTo(8.8);
    // 12% at 1.4s from the window start at 0% => 88/12 * 1.4s ≈ 10.27s.
    expect(
      estimator.update(12, { now: 1400, stage: "text_model" }),
    ).toBeCloseTo(10.27, 2);
    // A 1-point regression is noise, so hold rather than reset to null.
    expect(
      estimator.update(11, { now: 1600, stage: "text_model" }),
    ).toBeCloseTo(10.07, 2);
  });

  it("restarts on a large regression within a stage while holding the ETA", () => {
    const estimator = new ProgressEstimator(0);
    expect(estimator.update(50, { now: 10000, stage: "load" })).toBeCloseTo(10);
    expect(estimator.update(20, { now: 11000, stage: "load" })).toBeCloseTo(9);
    // From 20% at 11s to 30% at 13s: 70% remaining at that rate => 14s.
    expect(estimator.update(30, { now: 13000, stage: "load" })).toBeCloseTo(14);
  });

  it("returns null once at a stage change, then a fresh estimate", () => {
    const estimator = new ProgressEstimator(0);
    expect(
      estimator.update(50, { now: 1000, stage: "text_model" }),
    ).toBeCloseTo(1);
    expect(estimator.update(100, { now: 2000, stage: "text_model" })).toBe(0);
    expect(estimator.update(0, { now: 2200, stage: "spec_model" })).toBeNull();
    expect(
      estimator.update(20, { now: 3200, stage: "spec_model" }),
    ).toBeCloseTo(4);
  });

  it("only shows the placeholder at stage starts during a realistic load", () => {
    const estimator = new ProgressEstimator(0);
    const samples: [number, number, string][] = [
      [200, 5, "downloading"],
      [400, 10, "downloading"],
      [600, 10, "downloading"], // duplicate
      [800, 15, "downloading"],
      [1000, 0, "text_model"],
      [1200, 17, "text_model"],
      [1400, 0, "spec_model"],
      [1600, 20, "spec_model"],
      [1800, 0, "mmproj_model"],
      [2000, 50, "mmproj_model"],
    ];
    const etas = samples.map(([now, percentage, stage]) =>
      estimator.update(percentage, { now, stage }),
    );

    const nullIndexes = etas.flatMap((eta, index) =>
      eta === null ? [index] : [],
    );
    expect(nullIndexes).toEqual([4, 6, 8]); // only the three stage changes
    for (const index of [5, 7, 9]) expect(etas[index]).not.toBeNull();
  });

  it("reports zero at completion", () => {
    const estimator = new ProgressEstimator(0);
    estimator.update(50, 1000);
    expect(estimator.update(100, 2000)).toBe(0);
  });
});
