import type {
  ExtensionAPI,
  ExtensionCommandContext,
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
   * @param ctx Pi command context
   * @param pi Pi extension API
   */
  async switchToCurrent(
    ctx: ExtensionCommandContext,
    pi: ExtensionAPI,
  ): Promise<void> {
    await this.serverManager.update(pi);

    const candidate = await this.findCurrentModel();
    if (!candidate) {
      ctx.ui.notify(noCurrentModel(), "info");
      return;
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
        const candidate: Candidate = {
          model,
          server,
          loading,
          status: status as ModelStatus,
        };

        // Loading wins over loaded; same-category ties go to the last
        // candidate seen (scan-order proxy for "newest").
        if (
          !selected ||
          (candidate.loading && !selected.loading) ||
          candidate.loading === selected.loading
        ) {
          selected = candidate;
        }
      }
    }

    return selected;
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
