import { afterEach, describe, expect, it, vi } from "vitest";
import { powerCommand, stateCommand } from "../src/cli/commands/power.js";
import { cyclePower } from "../src/power-cycle.js";
import { TimeoutError } from "../src/errors.js";

const outlet = { mac: "00:11:22:33:44:55", address: "192.168.10.2", model: "EP25(US)",
  deviceType: "SMART.KASAPLUG", protocol: "TPAP", port: 80 };
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

function fakeRelay(initial = true) {
  vi.stubEnv("KASA_EMAIL", "example@example.test");
  vi.stubEnv("KASA_PASSWORD", "example-password");
  let on = initial;
  const setPower = vi.fn(async (next: boolean) => { on = next; });
  const read = vi.fn(async () => ({ on, network: "Example Wi-Fi" }));
  const io = { discover: vi.fn(async () => [outlet]), connect: vi.fn(async () => ({ read, setPower })),
    wait: vi.fn(async () => {}) };
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  return { io, output, read, setPower };
}

describe("local power commands", () => {
  it("blinks the IP-selected plug exactly three times and confirms that it ends on", async () => {
    const f = fakeRelay();
    await powerCommand("blink", outlet.address, { yes: true, json: true }, f.io);
    expect(f.io.discover).toHaveBeenCalledWith([outlet.address], 1800);
    expect(f.io.connect).toHaveBeenCalledWith(outlet, expect.objectContaining({ email: "example@example.test" }), 2500);
    expect(f.setPower.mock.calls).toEqual([[false], [true], [false], [true], [false], [true]]);
    expect(JSON.parse(f.output.mock.calls[0]![0] as string)).toMatchObject({
      changed: true, power: "on", mac: outlet.mac,
    });
  });

  it("changes one output by MAC and verifies the resulting state", async () => {
    const f = fakeRelay();
    await powerCommand("off", "00-11-22-33-44-55", { yes: true, json: true }, f.io);
    expect(f.setPower.mock.calls).toEqual([[false]]);
    expect(JSON.parse(f.output.mock.calls[0]![0] as string)).toMatchObject({ changed: true, power: "off" });
  });

  it("skips a redundant write", async () => {
    const f = fakeRelay();
    await powerCommand("on", outlet.mac, { yes: true, json: true }, f.io);
    expect(f.setPower).not.toHaveBeenCalled();
  });

  it("reads a discovered XOR device without asking for credentials or changing power", async () => {
    const f = fakeRelay(false);
    const legacy = { ...outlet, protocol: "XOR", port: 9999 };
    f.io.discover.mockResolvedValue([legacy]);
    await stateCommand(legacy.address, { readOnly: true, json: true }, f.io);
    expect(f.io.connect).toHaveBeenCalledWith(legacy, undefined, 2500);
    expect(f.setPower).not.toHaveBeenCalled();
    expect(JSON.parse(f.output.mock.calls[0]![0] as string)).toMatchObject({
      local: "ok", power: "off", mac: legacy.mac, protocol: "XOR",
    });
  });

  it("does not contact a device for a dry run or while read-only", async () => {
    const f = fakeRelay();
    await powerCommand("blink", outlet.mac, { dryRun: true, json: true }, f.io);
    await expect(powerCommand("off", outlet.mac, { yes: true, json: true, readOnly: true }, f.io))
      .rejects.toThrow("Read-only mode");
    expect(f.io.discover).not.toHaveBeenCalled();
    expect(f.setPower).not.toHaveBeenCalled();
  });

  it("restores power when the first off request has no answer, then stops", async () => {
    const set = vi.fn(async (on: boolean) => {
      if (!on) throw new TimeoutError({ operation: "Relay", timeoutMs: 30 });
    });
    await expect(cyclePower(set, 3, 1, async () => {})).rejects.toThrow("timed out");
    expect(set.mock.calls).toEqual([[false], [true]]);
  });
});
