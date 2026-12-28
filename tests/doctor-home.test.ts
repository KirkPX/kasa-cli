import { describe, expect, it, vi } from "vitest";
import { diagnoseHouse, type DoctorIO, type DoctorOptions } from "../src/diagnose-home.js";
import type { Advertisement } from "../src/kasa-discovery.js";
import { ConfigError, TimeoutError } from "../src/errors.js";
import { lastSeenAt } from "../src/client-cloud.js";
import type { Settings } from "../src/settings.js";

const plug: Advertisement = { mac: "00:11:22:33:44:01", address: "192.168.10.10",
  model: "EP25(US)", protocol: "TPAP", port: 80 };
const switchDevice: Advertisement = { mac: "00:11:22:33:44:02", address: "192.168.10.11",
  model: "KS225(US)", protocol: "KLAP", port: 80, version: 2 };
const ssid = "Example IoT";
const stored: Settings = { devices: {
  [plug.mac]: { name: "Desk", model: "EP25", address: plug.address, network: ssid },
  [switchDevice.mac]: { name: "Switch", model: "KS225", address: switchDevice.address },
} };
function fake(io: Partial<DoctorIO> = {}): DoctorIO {
  return {
    discover: vi.fn(async () => [switchDevice]),
    read: vi.fn(async () => ({ on: true, network: ssid })),
    cloud: vi.fn<DoctorIO["cloud"]>(async () => [{ name: "Desk", mac: "001122334401", model: "EP25(US)",
      status: "offline", hardware: "2.6", firmware: "1.4.1", type: "SMART.KASAPLUG", lastSeen: null }]),
    confirm: vi.fn<DoctorIO["confirm"]>(async () => "yes"),
    setPower: vi.fn(async () => {}),
    setup: vi.fn<DoctorIO["setup"]>(async () => "accepted"),
    sleep: vi.fn(async () => {}),
    note: vi.fn(),
    ...io,
  };
}
const target: DoctorOptions = { device: plug.mac, address: plug.address, ssid, model: "EP25" };

function find(out: Awaited<ReturnType<typeof diagnoseHouse>>, id: string) {
  return out.findings.find((f) => f.id === `kasa.${id}`);
}
describe("Kasa doctor report", () => {
  it("joins cloud and local answers by MAC, without guessing a last-seen time", async () => {
    const io = fake();
    const out = await diagnoseHouse(stored, {}, io);
    expect(out.devices).toMatchObject([
      { id: plug.mac, local: "no-answer", cloud: "offline", lastSeen: null, network: null },
      { id: switchDevice.mac, local: "ok", cloud: "unknown", network: ssid, power: "on" },
    ]);
    expect(out.devices[0]).not.toHaveProperty("power");
    expect(find(out, "setup-required")).toMatchObject({
      target: plug.mac, status: "fail", fix: { action: "kasa.setup", by: "person" },
      repair: { attempted: false, result: "waiting" },
    });
    expect(io.setPower).not.toHaveBeenCalled();
    expect(io.setup).not.toHaveBeenCalled();
  });

  it("reports off for a verified relay and omits power for bulbs or unread relay states", async () => {
    const bulb = { ...plug, mac: "00:11:22:33:44:03", model: "KL125", deviceType: "SMART.KASABULB" };
    const io = fake({
      discover: async () => [plug, switchDevice, bulb],
      read: async (device) => ({ on: device.mac === plug.mac ? null : false, network: ssid }),
    });
    const { devices } = await diagnoseHouse(stored, {}, io);
    expect(devices.find((device) => device.mac === switchDevice.mac)?.power).toBe("off");
    expect(devices.find((device) => device.mac === plug.mac)).not.toHaveProperty("power");
    expect(devices.find((device) => device.mac === bulb.mac)).not.toHaveProperty("power");
  });

  it("reports unread devices and names a missing cloud signing key", async () => {
    const io = fake({
      discover: async () => [plug, switchDevice],
      read: async (device) => {
        if (device.protocol === "TPAP") throw new ConfigError("The device rejected the saved account.");
        throw new TimeoutError({ operation: "Read KLAP", timeoutMs: 200 });
      },
      cloud: async () => { throw new ConfigError("Missing KASA_CLOUD_SIGNING_KEY."); },
    });
    const out = await diagnoseHouse(stored, {}, io);
    expect(out.devices).toMatchObject([
      { protocol: "TPAP", local: "unknown", cloud: "unknown" },
      { protocol: "KLAP", local: "no-answer", cloud: "unknown" },
    ]);
    expect(out.devices.every((device) => device.power === undefined)).toBe(true);
    expect(find(out, "cloud")).toMatchObject({ status: "warn", summary: "Missing KASA_CLOUD_SIGNING_KEY." });
  });

  it("leaves local status unknown for a paused device and keeps reading its cloud row", async () => {
    const settings = { devices: { [plug.mac]: { ...stored.devices?.[plug.mac], probe: false } } };
    const io = fake({ discover: vi.fn(async () => [plug]) });
    const result = await diagnoseHouse(settings, { device: plug.mac }, io);
    expect(io.discover).toHaveBeenCalledWith([]);
    expect(io.read).not.toHaveBeenCalled();
    expect(result.devices[0]).toMatchObject({ local: "unknown", cloud: "offline" });
  });

  it("passes a directly supplied address and keeps an offline device even without a cloud record", async () => {
    const io = fake({ cloud: async () => [] });
    const out = await diagnoseHouse({}, target, io);
    expect(io.discover).toHaveBeenCalledWith([plug.address]);
    expect(out.devices).toMatchObject([{ id: plug.mac, local: "no-answer", cloud: "unknown" }]);
  });

  it("returns a preview without opening setup or asking for permission", async () => {
    const io = fake();
    const out = await diagnoseHouse(stored, { ...target, repair: true, dryRun: true }, io);
    expect(find(out, "setup-required")?.repair).toMatchObject({ attempted: false, result: "skipped",
      detail: expect.stringContaining("DRY RUN") });
    expect(io.confirm).not.toHaveBeenCalled();
    expect(io.setup).not.toHaveBeenCalled();
  });

  it("keeps the person step and refuses a write in read-only mode", async () => {
    const io = fake();
    const out = await diagnoseHouse(stored, { ...target, repair: true, yes: true, wait: 30 }, io, "Read-only mode.");
    expect(find(out, "read-only")?.status).toBe("fail");
    expect(find(out, "setup-required")?.fix.step).toContain("Hold the button");
    expect(io.confirm).not.toHaveBeenCalled();
    expect(io.setup).not.toHaveBeenCalled();
  });

  it("waits for the reset and confirms the plug on the requested network", async () => {
    let joined = false;
    const setup = vi.fn<DoctorIO["setup"]>(async (_mac, _network, _wait, write) => {
      write();
      joined = true;
      return "unconfirmed";
    });
    const io = fake({ setup, discover: async () => joined ? [plug, switchDevice] : [switchDevice] });
    const out = await diagnoseHouse(stored, { ...target, repair: true, wait: 40 }, io);
    expect(setup).toHaveBeenCalledWith(plug.mac, ssid, 40, expect.any(Function));
    expect(io.note).toHaveBeenCalledWith(expect.stringContaining("Hold the button"));
    expect(find(out, "setup-required")).toMatchObject({ status: "ok", repair: { attempted: true, result: "fixed" } });
    expect(out.devices).toMatchObject([{ id: plug.mac, local: "ok", network: ssid }]);
  });

  it("reports a missing hotspot as waiting and records that it did not send a join", async () => {
    const io = fake({ setup: async () => { throw new TimeoutError({ operation: "hotspot", timeoutMs: 20 }); } });
    const out = await diagnoseHouse(stored, { ...target, repair: true, wait: 20 }, io);
    expect(find(out, "setup-required")?.repair).toMatchObject({ attempted: false, result: "waiting" });
  });

  it("turns on the selected switch and verifies the new state", async () => {
    let on = false;
    const setPower = vi.fn(async (_device, next) => { on = next; });
    const io = fake({ setPower, read: async () => ({ on, network: ssid }) });
    const out = await diagnoseHouse(stored, { device: switchDevice.mac, repair: true, repairAction: "turn-on" }, io);
    expect(setPower).toHaveBeenCalledExactlyOnceWith(switchDevice, true);
    expect(find(out, "power-repair")?.repair.result).toBe("fixed");
  });

  it("always restores power if the off request loses its reply", async () => {
    let on = true;
    const setPower = vi.fn(async (_device, next) => {
      on = next;
      if (!next) throw new TimeoutError({ operation: "relay", timeoutMs: 10 });
    });
    const io = fake({ setPower, read: async () => ({ on, network: ssid }) });
    const out = await diagnoseHouse(stored, { device: switchDevice.mac, repair: true, repairAction: "power-cycle" }, io);
    expect(setPower.mock.calls).toEqual([[switchDevice, false], [switchDevice, true]]);
    expect(find(out, "power-repair")?.repair.result).toBe("failed");
  });

  it("refuses to cycle a supply configured to power multiple devices", async () => {
    const io = fake();
    const settings = { devices: { ...stored.devices, [plug.mac]: { poweredBy: switchDevice.mac },
      "00:11:22:33:44:03": { poweredBy: switchDevice.mac } } };
    const out = await diagnoseHouse(settings, { device: switchDevice.mac, repair: true, repairAction: "power-cycle" }, io);
    expect(find(out, "power-repair")?.fix).toMatchObject({ by: "person", risk: "high" });
    expect(io.setPower).not.toHaveBeenCalled();
  });

  it("parses only explicit, valid service timestamps", () => {
    expect(lastSeenAt(null, 1765324800)).toBe("2025-12-10T00:00:00.000Z");
    expect(lastSeenAt(undefined, "2025-12-10T00:00:00")).toBeNull();
    expect(lastSeenAt("tomorrow", 99)).toBeNull();
  });
});
