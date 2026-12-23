import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CurrentModelSwitcher } from "../../src/managers/currentModelSwitcher";
import type { EventManager } from "../../src/managers/events";
import type { ServerManager } from "../../src/managers/server";
import type { Model } from "../../src/models/model";
import type { Server } from "../../src/servers/server";
import {
  currentModelSwitchFailed,
  modelNotRegistered,
  noCurrentModel,
  thinkingLevelAdjusted,
} from "../../src/ui/notifyMessages";
import { createMockCtx, createMockPi } from "../mocks/context";
import { createMockModel } from "../mocks/model";

interface Entry {
  id: string;
  status: string;
  aliases?: string[];
  args?: string[];
}

const makeModel = (id: string, aliases: string[] = []): Model =>
  createMockModel(id, { data: { id, aliases } } as Partial<Model>);

const makeServer = (providerId: string, entries: Entry[], models: Model[]) =>
  ({
    providerId,
    models,
    fetchModels: vi.fn(async () => ({
      object: "list",
      data: entries.map(({ id, status, aliases, args }) => ({
        id,
        aliases,
        status: { value: status, args: args ?? [], preset: "" },
      })),
    })),
  }) as unknown as Server;

const makeEventManager = () =>
  ({
    suppressModelSelectOnce: vi.fn(),
    clearModelSelectSuppression: vi.fn(),
    loadWithFeedback: vi.fn(),
  }) as unknown as EventManager;

describe("CurrentModelSwitcher", () => {
  let servers: Server[];
  let manager: ServerManager;
  let events: EventManager;
  let switcher: CurrentModelSwitcher;
  let pi: ExtensionAPI;
  let ctx: ReturnType<typeof createMockCtx>;
  let found: (provider: string, id: string) => { id: string } | undefined;
  let piModels: Record<string, { id: string }>;

  beforeEach(() => {
    servers = [];
    manager = {
      servers,
      update: vi.fn(async () => {}),
      refreshProvider: vi.fn(async () => {}),
    } as unknown as ServerManager;
    events = makeEventManager();
    switcher = new CurrentModelSwitcher(manager, events);

    piModels = {};
    found = vi.fn((_provider: string, id: string) => piModels[id]);
    ctx = createMockCtx(() => null);
    ctx.modelRegistry.find = found as unknown as typeof ctx.modelRegistry.find;
    pi = createMockPi({
      getThinkingLevel: vi.fn(() => "medium" as const),
      setModel: vi.fn(async () => true),
    });
  });

  const addServer = (providerId: string, entries: Entry[], models: Model[]) => {
    const server = makeServer(providerId, entries, models);
    servers.push(server);
    return server;
  };

  const useModel = (...models: Model[]) => {
    for (const model of models) piModels[model.id] = { id: model.id };
  };

  it("rescan servers and prefer a loading model over an already loaded one", async () => {
    const loaded = makeModel("loaded-model");
    const loading = makeModel("loading-model");
    addServer("provider-a", [{ id: loaded.id, status: "loaded" }], [loaded]);
    addServer("provider-b", [{ id: loading.id, status: "loading" }], [loading]);
    useModel(loaded, loading);

    await switcher.switchToCurrent(ctx, pi);

    expect(manager.update).toHaveBeenCalledWith(pi);
    expect(pi.setModel).toHaveBeenCalledWith(piModels[loading.id]);
  });

  it("treats downloading as loading", async () => {
    const downloading = makeModel("downloading-model");
    const loaded = makeModel("loaded-model");
    addServer("provider-a", [{ id: loaded.id, status: "loaded" }], [loaded]);
    addServer(
      "provider-b",
      [{ id: downloading.id, status: "downloading" }],
      [downloading],
    );
    useModel(downloading, loaded);

    await switcher.switchToCurrent(ctx, pi);

    expect(pi.setModel).toHaveBeenCalledWith(piModels[downloading.id]);
  });

  it("refreshes the provider config before switching", async () => {
    const loading = makeModel("loading-model");
    const server = addServer(
      "provider-b",
      [{ id: loading.id, status: "loading" }],
      [loading],
    );
    useModel(loading);

    await switcher.switchToCurrent(ctx, pi);

    expect(manager.refreshProvider).toHaveBeenCalledWith(server, pi);
    expect(
      vi.mocked(manager.refreshProvider).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(pi.setModel).mock.invocationCallOrder[0]);
  });

  it("attaches progress feedback when the current model is loading", async () => {
    const loading = makeModel("loading-model");
    addServer("provider-a", [{ id: loading.id, status: "loading" }], [loading]);
    useModel(loading);

    await switcher.switchToCurrent(ctx, pi);

    expect(events.loadWithFeedback).toHaveBeenCalledWith(loading, ctx, pi);
  });

  it("attaches progress feedback for a downloading model", async () => {
    const downloading = makeModel("downloading-model");
    addServer(
      "provider-a",
      [{ id: downloading.id, status: "downloading" }],
      [downloading],
    );
    useModel(downloading);

    await switcher.switchToCurrent(ctx, pi);

    expect(events.loadWithFeedback).toHaveBeenCalledWith(downloading, ctx, pi);
  });

  it("does not attach feedback for an already loaded model", async () => {
    const loaded = makeModel("loaded-model");
    addServer("provider-a", [{ id: loaded.id, status: "loaded" }], [loaded]);
    useModel(loaded);

    await switcher.switchToCurrent(ctx, pi);

    expect(events.loadWithFeedback).not.toHaveBeenCalled();
  });

  it("lets the last same-category candidate win", async () => {
    const first = makeModel("first-model");
    const second = makeModel("second-model");
    addServer(
      "provider-a",
      [
        { id: first.id, status: "sleeping" },
        { id: second.id, status: "loaded" },
      ],
      [first, second],
    );
    useModel(first, second);

    await switcher.switchToCurrent(ctx, pi);

    expect(pi.setModel).toHaveBeenCalledWith(piModels[second.id]);
  });

  it("matches aliases back to local models", async () => {
    const model = makeModel("canonical-model", ["alias-a"]);
    addServer("provider-a", [{ id: "alias-a", status: "loaded" }], [model]);
    useModel(model);

    await switcher.switchToCurrent(ctx, pi);

    expect(pi.setModel).toHaveBeenCalledWith(piModels[model.id]);
  });

  it("prefers an alias preset over the plain model id within the same status", async () => {
    const plain = makeModel("AtomicChat/Hy4-flash-GGUF:IQ2_XXS");
    const alias = makeModel("hy4-flash");
    addServer(
      "provider-a",
      [
        {
          id: alias.id,
          status: "loaded",
          args: ["--alias", "hy4-flash", "--hf-repo", plain.id],
        },
        { id: plain.id, status: "loaded", args: ["--hf-repo", plain.id] },
      ],
      [alias, plain],
    );
    useModel(alias, plain);

    await switcher.switchToCurrent(ctx, pi);

    expect(pi.setModel).toHaveBeenCalledWith(piModels[alias.id]);
  });

  it("still lets a real loading plain model beat a loaded alias", async () => {
    const plain = makeModel("AtomicChat/Hy4-flash-GGUF:IQ2_XXS");
    const alias = makeModel("hy4-flash");
    addServer(
      "provider-a",
      [
        {
          id: alias.id,
          status: "loaded",
          args: ["--alias", "hy4-flash", "--hf-repo", plain.id],
        },
        { id: plain.id, status: "loading", args: ["--hf-repo", plain.id] },
      ],
      [alias, plain],
    );
    useModel(alias, plain);

    await switcher.switchToCurrent(ctx, pi);

    expect(pi.setModel).toHaveBeenCalledWith(piModels[plain.id]);
  });

  it("notifies and does nothing when no model is loading or loaded", async () => {
    const model = makeModel("idle-model");
    addServer(
      "provider-a",
      [
        { id: model.id, status: "unloaded" },
        { id: "other", status: "downloaded" },
      ],
      [model],
    );

    await switcher.switchToCurrent(ctx, pi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(noCurrentModel(), "info");
    expect(pi.setModel).not.toHaveBeenCalled();
  });

  it("notifies when the selected model is not registered in Pi", async () => {
    const model = makeModel("missing-model");
    addServer("provider-a", [{ id: model.id, status: "loading" }], [model]);

    await switcher.switchToCurrent(ctx, pi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      modelNotRegistered(model.name),
      "error",
    );
    expect(pi.setModel).not.toHaveBeenCalled();
  });

  it("does not notify when the thinking level is preserved", async () => {
    const model = makeModel("model-a");
    addServer("provider-a", [{ id: model.id, status: "loaded" }], [model]);
    useModel(model);

    await switcher.switchToCurrent(ctx, pi);

    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("notifies when Pi clamps the thinking level", async () => {
    const model = makeModel("model-a");
    addServer("provider-a", [{ id: model.id, status: "loaded" }], [model]);
    useModel(model);
    vi.mocked(pi.getThinkingLevel)
      .mockReturnValueOnce("medium")
      .mockReturnValue("high");

    await switcher.switchToCurrent(ctx, pi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      thinkingLevelAdjusted(model.name, "medium", "high"),
      "info",
    );
  });

  it("suppresses the auto-load guard around the internal switch", async () => {
    const model = makeModel("model-a");
    addServer("provider-a", [{ id: model.id, status: "loading" }], [model]);
    useModel(model);
    vi.mocked(pi.setModel).mockImplementation(async () => {
      expect(events.suppressModelSelectOnce).toHaveBeenCalledTimes(1);
      expect(events.clearModelSelectSuppression).not.toHaveBeenCalled();
      return true;
    });

    await switcher.switchToCurrent(ctx, pi);

    expect(events.clearModelSelectSuppression).toHaveBeenCalledTimes(1);
  });

  it("clears the suppression guard when Pi refuses the switch", async () => {
    const model = makeModel("model-a");
    addServer("provider-a", [{ id: model.id, status: "loading" }], [model]);
    useModel(model);
    vi.mocked(pi.setModel).mockResolvedValue(false);

    await switcher.switchToCurrent(ctx, pi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      currentModelSwitchFailed(model.name),
      "error",
    );
    expect(events.clearModelSelectSuppression).toHaveBeenCalledTimes(1);
  });

  it("clears the suppression guard and reports errors from setModel", async () => {
    const model = makeModel("model-a");
    addServer("provider-a", [{ id: model.id, status: "loading" }], [model]);
    useModel(model);
    vi.mocked(pi.setModel).mockRejectedValue(new Error("No API key"));

    await switcher.switchToCurrent(ctx, pi);

    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("No API key"),
      "error",
    );
    expect(events.clearModelSelectSuppression).toHaveBeenCalledTimes(1);
  });
});
