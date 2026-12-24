import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  switchToCurrent: vi.fn<(...args: unknown[]) => Promise<void>>(),
  initialize: vi.fn(),
  getErrors: vi.fn<() => string[]>(),
  getWarnings: vi.fn<() => string[]>(),
}));

vi.mock("../src/managers/server", () => ({
  ServerManager: class {
    initialize = mocks.initialize;
    getErrors = mocks.getErrors;
    getWarnings = mocks.getWarnings;
  },
}));

vi.mock("../src/managers/currentModelSwitcher", () => ({
  CurrentModelSwitcher: class {
    switchToCurrent = mocks.switchToCurrent;
  },
}));

vi.mock("../src/managers/events", () => ({
  EventManager: class {
    onBeforeProviderRequest = vi.fn();
    onModelSelect = vi.fn();
    onSessionBeforeSwitch = vi.fn();
    onSessionShutdown = vi.fn();
    onProviderStreamEvent = vi.fn();
    onMessageEnd = vi.fn();
  },
}));

vi.mock("../src/managers/command", () => ({
  CommandManager: class {
    getArgumentCompletions = vi.fn();
    handleCommand = vi.fn();
  },
}));

vi.mock("../src/managers/inflightTracker", () => ({
  InflightTracker: class {},
}));

vi.mock("../src/managers/completionTracker", () => ({
  CompletionTracker: class {},
}));

vi.mock("../src/servers/serverFactory", () => ({
  ServerFactory: class {},
}));

vi.mock("../src/settings/settings", () => ({
  SettingsService: {
    create: () => ({}),
  },
}));

import extension from "../src/index";

type SessionStartHandler = (event: { reason: string }, ctx: any) => unknown;

async function setup() {
  const handlers: Record<string, SessionStartHandler> = {};
  const notify = vi.fn();
  const ctx = { ui: { notify } } as any;
  const pi = {
    on: vi.fn((name: string, handler: SessionStartHandler) => {
      handlers[name] = handler;
    }),
    registerCommand: vi.fn(),
  } as any;

  await (extension as (pi: unknown) => Promise<void>)(pi);

  return { handlers, ctx, notify, pi };
}

describe("session_start automatic model switch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.switchToCurrent.mockResolvedValue(undefined);
    mocks.getErrors.mockReturnValue([]);
    mocks.getWarnings.mockReturnValue([]);
  });

  for (const reason of ["startup", "reload", "new", "resume", "fork"]) {
    it(`switches to the current llama.cpp model on ${reason}`, async () => {
      const { handlers, ctx, pi } = await setup();

      handlers.session_start({ reason }, ctx);

      expect(mocks.switchToCurrent).toHaveBeenCalledWith(ctx, pi);
    });
  }

  it("shows startup errors and warnings only on initial startup", async () => {
    mocks.getErrors.mockReturnValue(["server error"]);
    mocks.getWarnings.mockReturnValue(["server warning"]);
    const { handlers, ctx, notify } = await setup();

    handlers.session_start({ reason: "startup" }, ctx);

    expect(notify).toHaveBeenCalledWith("server error", "error");
    expect(notify).toHaveBeenCalledWith("server warning", "warning");

    const later = await setup();
    later.handlers.session_start({ reason: "resume" }, later.ctx);
    expect(later.notify).not.toHaveBeenCalled();
  });

  it("does not block startup on the server rescan", async () => {
    let resolveSwitch: () => void;
    mocks.switchToCurrent.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveSwitch = resolve;
      }),
    );
    const { handlers, ctx } = await setup();

    const result = handlers.session_start({ reason: "startup" }, ctx);

    expect(result).toBeUndefined();
    expect(mocks.switchToCurrent).toHaveBeenCalled();
    resolveSwitch!();
  });

  it("notifies an unexpected switch failure", async () => {
    mocks.switchToCurrent.mockRejectedValue(new Error("boom"));
    const { handlers, ctx, notify } = await setup();

    handlers.session_start({ reason: "startup" }, ctx);
    await Promise.resolve();

    expect(notify).toHaveBeenCalledWith("boom", "error");
  });
});
