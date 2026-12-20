import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { PROVIDER_NAME } from "../constants";
import { join } from "node:path";

/**
 * Wraps one or more lines in the standard warning header.
 */
export const warnUser = (...lines: string[]): string =>
  ["[pi-llama-cpp]", ...lines].join("\n");

/**
 * Extracts a human-readable message from an unknown error value.
 *
 * @param err The error value to extract a message from.
 */
export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

// -- Warning messages --------------------------------------------------------

/**
 * Generates a warning message for servers that require an API key.
 * Centralized so both the runtime manager and the editor wizard use
 * identical wording.
 *
 * @param baseUrl The server URL that requires authentication.
 * @param providerId The provider ID for the login command.
 */
export const authRequiredMessage = (
  baseUrl: string,
  providerId: string,
): string =>
  warnUser(
    `Server at '${baseUrl}' requires a valid API key.`,
    `Configure the key via '/login ${providerId}' or in '${join(
      getAgentDir(),
      "auth.json",
    )}'.`,
  );

/**
 * Generates a warning message for a server that timed out during initialization.
 *
 * @param baseUrl The server URL that timed out.
 * @param timeout The timeout in milliseconds.
 */
export const timeoutMessage = (baseUrl: string, timeout: number): string =>
  warnUser(
    `Server initialization for '${baseUrl}' took more than ${timeout} ms, so it has been skipped.`,
    `Run '/models' to retry without timeout and see all models.`,
  );

/**
 * Generates the dialog prompt shown when a session switch is attempted
 * during a model load. Blocking: the user decides how to proceed.
 *
 * @param modelName The name of the model that is loading.
 */
export const sessionSwitchWarning = (modelName: string): string =>
  warnUser(
    `Session change detected while '${modelName}' is still loading.`,
    "The load keeps running in the background, but the new session's UI won't track it.",
  );

/**
 * Generates the notice shown when the user cancels a session switch
 * during a model load.
 *
 * @param modelName The name of the model that is loading.
 */
export const sessionSwitchCancelledNotice = (modelName: string): string =>
  warnUser(
    `Switch cancelled — waiting for '${modelName}' to finish loading in this session.`,
  );

/**
 * Generates a warning message when a duplicate server URL is found at initialization.
 *
 * @param url The duplicate URL.
 */
export const duplicateUrlWarning = (url: string): string =>
  warnUser(`Duplicate server URL '${url}' — skipping`);

/**
 * Generates a warning when a subcommand requires TUI mode.
 *
 * @param label The label of the subcommand (e.g. "settings", "servers").
 */
export const tuiRequired = (label: string): string =>
  warnUser(`/models ${label} requires an interactive session (TUI)`);

/**
 * Generates a warning message for a provider that failed to initialize.
 *
 * @param url The provider URL.
 */
export const providerUnreachable = (url: string): string =>
  warnUser(`Server at '${url}' is unreachable.`);

// -- Info messages -----------------------------------------------------------

/**
 * Generates an info message for ctx.ui.notify with "info" level.
 * No prefix — these are status updates, not warnings.
 */
export const logInfo = (...lines: string[]): string => lines.join("\n");

const BAR_WIDTH = 20;
/**
 * Full-width shade glyphs for the transition cell, ordered lightest to
 * darkest: ░ (25%), ▒ (50%), ▓ (75%). Unlike the left-aligned fractional
 * blocks (▏…▉), these fill the whole cell, so no blank gap can appear
 * between the completed and pending parts of the bar.
 */
const SHADE_BLOCKS = ["░", "▒", "▓"];

/**
 * Renders a fixed-width unicode progress bar with a shaded transition cell.
 * The total number of cells is always `width`, including the transition cell.
 *
 * @param percentage Progress percentage (0-100).
 * @param width Number of cells in the bar.
 */
export const formatProgressBar = (
  percentage: number,
  width = BAR_WIDTH,
): string => {
  if (width <= 0) return "";
  const value = Number.isFinite(percentage)
    ? Math.max(0, Math.min(100, percentage))
    : 0;
  const exact = (value / 100) * width;
  let full = Math.floor(exact);
  let eighths = Math.round((exact - full) * 8);
  // Rounding can carry the fractional part into a whole extra cell.
  if (eighths === 8) {
    full += 1;
    eighths = 0;
  }
  // 1-2/8 → ░, 3-5/8 → ▒, 6-7/8 → ▓.
  const partial =
    eighths > 0 ? SHADE_BLOCKS[eighths <= 2 ? 0 : eighths <= 5 ? 1 : 2] : "";
  const empty = Math.max(0, width - full - (partial ? 1 : 0));
  return "█".repeat(full) + partial + "░".repeat(empty);
};

/**
 * Formats an estimated time remaining as a compact human-readable string.
 *
 * @param seconds Estimated seconds left, or null when unknown.
 */
export const formatEta = (seconds: number | null | undefined): string => {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0)
    return "ETA --";
  const total = Math.ceil(seconds);
  if (total < 60) return `ETA ~${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `ETA ~${minutes}m ${total % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `ETA ~${hours}h ${minutes % 60}m`;
};

/**
 * Generates an info message when a model starts unloading.
 *
 * @param name The name of the model being unloaded.
 */
export const unloadingModel = (name: string): string =>
  logInfo(`Unloading ${name}...`);

/**
 * Generates an info message when a model has finished unloading.
 *
 * @param name The name of the unloaded model.
 */
export const unloadedModel = (name: string): string =>
  logInfo(`Unloaded ${name}`);

/**
 * Generates an info message when a model starts loading or during polling.
 *
 * @param name The name of the model being loaded.
 * @param elapsed Seconds elapsed since the load started.
 */
export const loadingModelPolling = (name: string, elapsed: number): string =>
  logInfo(`Loading ${name}... (${elapsed}s elapsed)`);

/**
 * Generates an info message for model load progress.
 *
 * @param name The name of the model being loaded.
 * @param percentage The loading progress percentage.
 * @param stage Optional stage description (e.g. "text_model", "downloading").
 * @param etaSeconds Estimated seconds left, or null when unknown.
 */
export const loadingModelProgress = (
  name: string,
  percentage: number,
  stage?: string,
  etaSeconds?: number | null,
): string => {
  const value = Number.isFinite(percentage)
    ? Math.max(0, Math.min(100, percentage))
    : 0;
  return logInfo(
    `Loading ${name}... ${formatProgressBar(value)} ${Math.round(value)}%` +
      `${stage ? ` (${stage})` : ""} · ${formatEta(etaSeconds)}`,
  );
};

/**
 * Generates an info message when a model is ready.
 *
 * @param name The name of the ready model.
 */
export const modelReady = (name: string): string =>
  logInfo(`Model ${name} ready`);

/**
 * Generates an info message when all provider models start unloading.
 */
export const unloadingAllModels = (): string =>
  logInfo(`Unloading ${PROVIDER_NAME} models...`);

/**
 * Generates an info message when all provider models have finished unloading.
 */
export const unloadedAllModels = (): string =>
  logInfo(`Unloaded all ${PROVIDER_NAME} models`);

/**
 * Generates a warning message when some models failed to unload.
 *
 * @param failed The number of models whose unload was rejected.
 */
export const unloadedAllModelsExcept = (failed: number): string =>
  warnUser(`All models unloaded except ${failed} (see errors)`);

/**
 * Generates an info message when all provider models start reloading.
 */
export const reloadingAllModels = (): string =>
  logInfo(`Reloading currently-loaded ${PROVIDER_NAME} models...`);

/**
 * Generates an info message when all provider models have finished reloading.
 */
export const reloadedAllModels = (): string =>
  logInfo(`Reloaded all previously-loaded ${PROVIDER_NAME} models`);

/**
 * Generates an info message when there are no loaded or sleeping models to reload.
 */
export const noModelsToReload = (): string =>
  logInfo(`No loaded or sleeping models to reload`);

/**
 * Generates an info message when there are no reasoning models with active completions.
 */
export const skipThinkingUnavailable = (): string =>
  logInfo(`No reasoning models with active completions`);

/**
 * Generates an info message when a reasoning end is forced.
 */
export const skipThinkingSuccess = (): string =>
  logInfo(`Skipped thinking process`);

/**
 * Generates an info message when a reasoning end fails.
 */
export const skipThinkingFail = (message: string): string =>
  logInfo(`Thinking couldn't be skipped: ${message}`);

/**
 * Notice shown when `/models current` finds no loading or loaded model.
 */
export const noCurrentModel = (): string =>
  logInfo(`No loading or loaded llama.cpp model found.`);

/**
 * Error shown when the selected model is not registered with Pi.
 */
export const modelNotRegistered = (name: string): string =>
  logInfo(
    `Model '${name}' is not registered in Pi.`,
    `Run '/models' to refresh the provider list.`,
  );

/**
 * Error shown when Pi refuses the model switch (for example, no API key).
 */
export const currentModelSwitchFailed = (name: string): string =>
  logInfo(`Could not switch to '${name}'.`);

/**
 * Notice shown when Pi clamps the thinking level for the new model.
 */
export const thinkingLevelAdjusted = (
  name: string,
  before: string,
  after: string,
): string =>
  logInfo(
    `Thinking level adjusted from ${before} to ${after} for '${name}'.`,
    `The new model does not support the previous level.`,
  );
