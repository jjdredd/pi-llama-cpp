import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { DataProperty } from "../interfaces/endpoints/models";
import type { Model } from "../models/model";
import type { Server } from "../servers/server";
import {
  currentModelSwitchFailed,
  errorMessage,
  logInfo,
  modelNotRegistered,
  noCurrentModel,
  thinkingLevelAdjusted,
} from "../ui/notifyMessages";
import type { EventManager } from "./events";
import type { ServerManager } from "./server";

/** Status values reported by llama.cpp's `/v1/models` endpoint. */
type ModelStatus = "loading" | "downloading" | "loaded" | "sleeping";

interface Candidate {
  model: Model;
  server: Server;
  /** Loading/downloading candidates beat already loaded ones. */
  loading: boolean;
  status: ModelStatus;
  /** Underlying source (e.g. --hf-repo) shared by plain and alias presets. */
  source: string;
  /** Whether the entry is an alias preset rather than the plain model id. */
  alias: boolean;
}

/** Statuses that make a model eligible for `/models current`. */
const ELIGIBLE_STATUSES = new Set<string>([
  "loading",
  "downloading",
  "loaded",
  "sleeping",
]);

const LOADING_STATUSES = new Set<string>(["loading", "downloading"]);

/**
 * Switches Pi to the llama.cpp model that is currently loading or loaded.
 *
 * Detection is deliberately polling-only: it re-scans configured servers,
 * asks each one for `/v1/models`, and reads `data[].status.value`. No SSE or
 * persisted state is involved, so the command works even when SSE is off.
 */
export class CurrentModelSwitcher {
  constructor(
    private readonly serverManager: ServerManager,
    private readonly eventManager: EventManager,
  ) {}

  /**
   * Rescans servers, picks the current model, and switches Pi to it.
   *
   * Selection: loading/downloading models beat loaded/sleeping ones. Within
   * a category the last model encountered wins — llama.cpp does not expose
   * a load timestamp, so scan order is the closest available "newest wins".
   *
   * @param ctx Pi extension context (command or session_start)
   * @param pi Pi extension API
   */
  async switchToCurrent(
    ctx: ExtensionContext,
    pi: ExtensionAPI,
  ): Promise<void> {
    await this.serverManager.update(pi);

    const candidate = await this.findCurrentModel();
    if (!candidate) {
      ctx.ui.notify(noCurrentModel(), "info");
      return;
    }

    // A loading model's capabilities can still be in flux. Re-register this
    // server right before the switch so Pi clamps the thinking level against
    // the config we just scanned (the same refresh the load path performs
    // once the model is ready).
    try {
      await this.serverManager.refreshProvider?.(candidate.server, pi);
    } catch (err) {
      ctx.ui.notify(errorMessage(err), "error");
    }

    const piModel = ctx.modelRegistry.find(
      candidate.server.providerId,
      candidate.model.id,
    );
    if (!piModel) {
      ctx.ui.notify(modelNotRegistered(candidate.model.name), "error");
      return;
    }

    const before = ctx.thinkingLevel ?? pi.getThinkingLevel();
    // Pi fires model_select and clamps the thinking level to the new model.
    // Suppress our own auto-load handler for that internally triggered event.
    this.eventManager.suppressModelSelectOnce();
    let switched = false;
    try {
      switched = await pi.setModel(piModel);
    } catch (err) {
      ctx.ui.notify(
        logInfo(
          `Could not switch to '${candidate.model.name}': ${errorMessage(err)}`,
        ),
        "error",
      );
      return;
    } finally {
      this.eventManager.clearModelSelectSuppression();
    }
    if (!switched) {
      ctx.ui.notify(currentModelSwitchFailed(candidate.model.name), "error");
      return;
    }

    const after = pi.getThinkingLevel();
    if (after !== before) {
      ctx.ui.notify(
        thinkingLevelAdjusted(candidate.model.name, before, after),
        "info",
      );
    }

    if (candidate.loading) {
      // The internal switch suppresses model_select auto-load, so nothing
      // would otherwise attach progress feedback here. Reuse the load path
      // to show the progress bar and to re-clamp the thinking level once the
      // model finishes loading.
      void Promise.resolve(
        this.eventManager.loadWithFeedback?.(candidate.model, ctx, pi),
      ).then(() => {
        // Pi's post-load switch falls back to the (possibly clamped) current
        // level when no default is set. Re-apply the pre-switch level so it
        // gets clamped against the freshly registered capabilities.
        pi.setThinkingLevel?.(before);
      });
    }
  }

  /** Returns the selected candidate, or `undefined` when none is active. */
  private async findCurrentModel(): Promise<Candidate | undefined> {
    let selected: Candidate | undefined;

    // Sequential on purpose: llama.cpp has no load timestamp, so the last
    // candidate found in scan order is our "newest wins" proxy.
    for (const server of this.serverManager.servers) {
      let data: DataProperty[];
      try {
        const models = await server.fetchModels();
        data = Array.isArray(models.data) ? models.data : [];
      } catch {
        // A server that fails to answer /v1/models has no usable status.
        continue;
      }

      for (const entry of data) {
        const status = entry.status?.value?.toLowerCase();
        if (!status || !ELIGIBLE_STATUSES.has(status)) continue;

        const model = this.findModel(server, entry);
        if (!model) continue;

        const loading = LOADING_STATUSES.has(status);
        const source = this.modelSource(entry.status?.args);
        const candidate: Candidate = {
          model,
          server,
          loading,
          status: status as ModelStatus,
          source: source ?? entry.id,
          alias: Boolean(source && source !== entry.id),
        };

        if (!selected || this.isBetter(candidate, selected))
          selected = candidate;
      }
    }

    return selected;
  }

  /**
   * Extracts the underlying model source from a preset's rendered args.
   * llama.cpp aliases a preset by giving it a different `--alias` while the
   * `--hf-repo`/`--model` value stays the same as the plain model id.
   */
  private modelSource(args: string[] | undefined): string | undefined {
    if (!args) return undefined;
    for (let i = 0; i < args.length - 1; i++) {
      const arg = args[i];
      if (arg !== "--hf-repo" && arg !== "--model" && arg !== "--model-path") {
        continue;
      }
      const value = args[i + 1];
      if (value && !value.startsWith("-")) return value;
    }
    return undefined;
  }

  /** Returns true when `candidate` should replace `current` as the selection. */
  private isBetter(candidate: Candidate, current: Candidate): boolean {
    // Loading/downloading models beat already loaded ones.
    if (candidate.loading !== current.loading) return candidate.loading;

    // Within the same category, prefer the alias preset over the plain model
    // id when both describe the same underlying model. This avoids selecting
    // the plain `AtomicChat/...` entry when its `hy4-flash` alias is active.
    if (
      candidate.source === current.source &&
      candidate.alias !== current.alias
    ) {
      return candidate.alias;
    }

    // Otherwise the last candidate seen wins (scan-order "newest" proxy).
    return true;
  }

  /** Matches a `/v1/models` entry back to the local model it describes. */
  private findModel(server: Server, entry: DataProperty): Model | undefined {
    const { id } = entry;
    return (
      server.models.find((model) => model.id === id) ??
      server.models.find((model) => model.data.aliases?.includes(id)) ??
      server.models.find((model) =>
        entry.aliases?.some((alias) => alias === model.id),
      )
    );
  }
}
