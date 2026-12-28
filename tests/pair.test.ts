import { afterEach, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { pairCommand } from "../src/cli/commands/pair.js";
import { ConfigError } from "../src/errors.js";

const target = "00:11:22:33:44:55";
const opts = { yes: true, json: true, controller: resolve("fake-controller") };
const homekit = { mfi_setup_code: "112-23-344", mfi_token_token: "fixture-token" };
const matter = { setup_code: "12345678901", setup_payload: "MT:EXAMPLE" };

function fake() {
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  const rpc = vi.fn(async (method: string): Promise<unknown> => {
    if (method === "get_homekit_info") return homekit;
    if (method === "get_matter_setup_info") return matter;
    if (method === "start_commission") return { expired_time: 180 };
  });
  const connect = vi.fn(async () => rpc);
  return { output, rpc, connect, controller: { check: vi.fn(async () => {}), run: vi.fn(async () => {}) } };
}

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("controller pairing handoff", () => {
  it("hands a HomeKit controller the setup code alone and keeps it out of output", async () => {
    const f = fake();
    await pairCommand(target, "homekit", opts, f.connect, f.controller);
    expect(f.rpc.mock.calls).toEqual([["get_homekit_info"]]);
    expect(f.controller.run).toHaveBeenCalledExactlyOnceWith(opts.controller,
      { version: 1, protocol: "homekit", code: homekit.mfi_setup_code });
    expect(JSON.stringify(f.output.mock.calls)).not.toMatch(/112-23-344|fixture-token/);
  });

  it("opens the Matter window before retrieving pairing information when requested", async () => {
    const f = fake();
    await pairCommand(target, "matter", { ...opts, openWindow: true }, f.connect, f.controller);
    expect(f.rpc.mock.calls).toEqual([["start_commission"], ["get_matter_setup_info"]]);
    expect(f.controller.run).toHaveBeenCalledExactlyOnceWith(opts.controller,
      { version: 1, protocol: "matter", code: matter.setup_code, payload: matter.setup_payload });
    expect(JSON.stringify(f.output.mock.calls)).not.toMatch(/12345678901|MT:EXAMPLE/);
  });

  it("does not open a pairing window by default and accepts a QR payload alone", async () => {
    const f = fake();
    f.rpc.mockResolvedValueOnce({ setup_payload: matter.setup_payload, setup_code: null });
    await pairCommand(target, "matter", opts, f.connect, f.controller);
    expect(f.rpc.mock.calls).toEqual([["get_matter_setup_info"]]);
    expect(f.controller.run).toHaveBeenCalledExactlyOnceWith(opts.controller,
      { version: 1, protocol: "matter", payload: matter.setup_payload, code: undefined });
  });

  it("does not reach the device or controller on dry-run, in read-only mode or without approval", async () => {
    const f = fake();
    await pairCommand(target, "matter", { ...opts, openWindow: true, dryRun: true }, f.connect, f.controller);
    await expect(pairCommand(target, "matter", { ...opts, readOnly: true }, f.connect, f.controller)).rejects.toThrow(ConfigError);
    await pairCommand(target, "matter", { ...opts, yes: false }, f.connect, f.controller);
    expect(f.connect).not.toHaveBeenCalled();
    expect(f.controller.run).not.toHaveBeenCalled();
  });

  it("validates the controller before opening a Matter window", async () => {
    const f = fake();
    f.controller.check.mockRejectedValueOnce(new ConfigError("Invalid executable"));
    await expect(pairCommand(target, "matter", { ...opts, openWindow: true }, f.connect, f.controller))
      .rejects.toThrow("Invalid executable");
    expect(f.connect).not.toHaveBeenCalled();
  });

  it("refuses invalid pairing information and reveals no fields from the device", async () => {
    const f = fake();
    f.rpc.mockResolvedValueOnce({ setup_code: "secret in wrong field", setup_payload: null });
    await expect(pairCommand(target, "matter", opts, f.connect, f.controller))
      .rejects.toThrow("did not supply a Matter setup code");
    expect(f.controller.run).not.toHaveBeenCalled();
  });
});
