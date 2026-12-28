import { afterEach, describe, expect, it, vi } from "vitest";
import { featureCommand } from "../src/cli/commands/features.js";
import { legacyPayload, legacyTarget } from "../src/client-lan.js";

const target = "00:11:22:33:44:55";
const opts = { json: true, yes: true };
function fake() {
  const rpc = vi.fn<(method: string, params?: unknown, legacy?: unknown) => Promise<unknown>>();
  const connect = vi.fn(async () => rpc);
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  return { rpc, connect, output };
}
afterEach(() => vi.restoreAllMocks());

describe("model-specific device operations", () => {
  it("reads an unlit KL430 with its last light settings", async () => {
    const f = fake();
    f.rpc.mockResolvedValueOnce({ light_state: { on_off: 0,
      dft_on_state: { hue: 180, saturation: 30, brightness: 65, color_temp: 0 } } });
    await featureCommand(target, "light", { json: true }, f.connect);
    expect(JSON.parse(f.output.mock.calls[0]![0])).toMatchObject({ on: false, hue: 180, brightness: 65 });
  });

  it("uses the model's light service for color and white temperature", async () => {
    const f = fake();
    await featureCommand(target, "color-set", { ...opts, data: '{"hue":180,"saturation":45,"brightness":50}' }, f.connect);
    await featureCommand(target, "temperature-set", { ...opts, data: '{"color_temp":3700}' }, f.connect);
    const change = { hue: 180, saturation: 45, brightness: 50, color_temp: 0 };
    const old = { ...change, on_off: 1, ignore_default: 1 };
    expect(f.rpc.mock.calls[0]?.slice(0, 2)).toEqual(["set_device_info", change]);
    const cmd = f.rpc.mock.calls[0]?.[2] as Parameters<typeof legacyTarget>[0];
    expect(legacyPayload(legacyTarget(cmd, "KL125"))).toEqual({
      "smartlife.iot.smartbulb.lightingservice": { transition_light_state: old },
    });
    expect(legacyPayload(legacyTarget(cmd, "KL430(US)"))).toEqual({
      "smartlife.iot.lightStrip": { set_light_state: old },
    });
    expect(f.rpc.mock.calls[1]?.slice(0, 2)).toEqual(["set_device_info", { color_temp: 3700 }]);
  });

  it("uses the light strip's effect service with the Aurora preset", async () => {
    const f = fake();
    f.rpc.mockResolvedValueOnce({ lighting_effect_state: { name: "Aurora", id: "", enable: 0, custom: 0, brightness: 100 } });
    await featureCommand(target, "strip-aurora-set", { ...opts, data: '{"enabled":true,"brightness":30}' }, f.connect);
    expect(f.rpc.mock.calls[1]?.[2]).toMatchObject({
      module: "smartlife.iot.lighting_effect", method: "set_lighting_effect",
      params: { name: "Aurora", brightness: 30, enable: 1, sequence: [[120, 100, 100], [240, 100, 100], [260, 100, 100], [280, 100, 100]] },
    });
  });

  it("reads the strip outlets and sends XOR power to one verified outlet", async () => {
    const f = fake();
    const outlets = { children: [{ id: "socket1", alias: "Lamp", state: 0 }, { id: "socket2", state: 1 }] };
    f.rpc.mockResolvedValueOnce(outlets).mockResolvedValueOnce(outlets);
    await featureCommand(target, "outlets", { json: true }, f.connect);
    expect(JSON.parse(f.output.mock.calls[0]![0])).toEqual([
      { id: "socket1", name: "Lamp", on: false, kind: "outlet" }, { id: "socket2", on: true, kind: "outlet" },
    ]);
    await featureCommand(target, "outlet-set", { ...opts, data: '{"id":"socket1","on":true}' }, f.connect);
    expect(legacyPayload(f.rpc.mock.calls[2]?.[2] as Parameters<typeof legacyPayload>[0])).toEqual({
      context: { child_ids: ["socket1"] }, system: { set_relay_state: { state: 1 } },
    });
  });

  it("reads the KS240 children and changes the fan using the nested request", async () => {
    const f = fake();
    f.rpc.mockResolvedValueOnce({ start_index: 0, sum: 2, child_device_list: [
      { device_id: "light", device_on: false, category: "kasa.switch.outlet.sub-dimmer", brightness: 60 },
    ] }).mockResolvedValueOnce({ start_index: 1, sum: 2, child_device_list: [
      { device_id: "fan", device_on: false, category: "kasa.switch.outlet.sub-fan", fan_speed_level: 3 },
    ] }).mockResolvedValueOnce({ responseData: { error_code: 0 } });
    await featureCommand(target, "fan-speed-set", { ...opts, data: '{"id":"fan","speed":2}' }, f.connect);
    expect(f.rpc.mock.calls[1]).toEqual(["get_child_device_list", { start_index: 1 }]);
    expect(f.rpc.mock.calls[2]).toEqual(["control_child", {
      device_id: "fan", requestData: { method: "set_device_info", params: { device_on: true, fan_speed_level: 2 } },
    }]);
  });

  it("rejects wrong child types before writing, and skips the device on dry-run", async () => {
    const f = fake();
    const data = '{"id":"socket1","speed":2}';
    await featureCommand(target, "fan-speed-set", { ...opts, data, dryRun: true }, f.connect);
    expect(f.connect).not.toHaveBeenCalled();
    f.rpc.mockResolvedValueOnce({ children: [{ id: "socket1", state: 0 }] });
    await expect(featureCommand(target, "fan-speed-set", { ...opts, data }, f.connect)).rejects.toThrow("No such fan");
    expect(f.rpc).toHaveBeenCalledOnce();
  });

  it("rejects a child reply when the parent succeeds but the child returns an error", async () => {
    const f = fake();
    f.rpc.mockResolvedValueOnce({ start_index: 0, sum: 1, child_device_list: [
      { device_id: "light", device_on: true, category: "kasa.switch.outlet.sub-dimmer", brightness: 35 },
    ] }).mockResolvedValueOnce({ responseData: { error_code: -1 } });
    await expect(featureCommand(target, "child-brightness-set", { ...opts, data: '{"id":"light","brightness":20}' }, f.connect))
      .rejects.toThrow("did not confirm");
  });
});
