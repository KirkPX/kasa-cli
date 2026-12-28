import { afterEach, describe, expect, it, vi } from "vitest";
import { featureCommand, unbindCommand } from "../src/cli/commands/features.js";
import { deviceFeatures } from "../src/device-features.js";

const device = "00:11:22:33:44:55";
const opts = { yes: true, json: true };
const schedule = { mode: "REPEAT", week_day: 127, enable: true, s_type: "SUNSET", s_min: 0,
  time_offset: -15, desired_states: { on: true } };
const timer = { enable: true, delay: 120, desired_states: { on: false } };
const away = { mode: "REPEAT", week_day: 127, enable: true,
  start_time_type: "SUNSET", start_min: 0, end_time_type: "NORMAL", end_min: 1260 };

function record(reply: unknown = {}) {
  const rpc = vi.fn(async (_method: string, _params?: unknown, _legacy?: unknown) => reply);
  const connect = vi.fn(async () => rpc);
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  return { rpc, connect, output };
}

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("allowlisted device operations", () => {
  it.each([
    ["schedule-add", "add_schedule_rule", schedule],
    ["schedule-edit", "edit_schedule_rule", { ...schedule, id: "rule1" }],
    ["countdown-add", "add_countdown_rule", timer],
    ["countdown-edit", "edit_countdown_rule", { ...timer, id: "rule1" }],
    ["away-add", "add_antitheft_rule", away],
    ["away-edit", "edit_antitheft_rule", { ...away, id: "rule1" }],
    ["auto-off-set", "set_auto_off_config", { enable: true, delay_min: 20 }],
    ["brightness-set", "set_device_info", { brightness: 25 }],
    ["presets-set", "set_preset_rules", { brightness: [25, 100] }],
    ["fade-set", "set_on_off_gradually_info", { on_state: { enable: true, duration: 5 } }],
    ["dimmer-calibrate", "set_calibrate_brightness", { min_threshold: 10, max_threshold: 90 }],
    ["dimmer-calibration-test", "test_dimmer_calibration", { delay: 2, duration: 5 }],
    ["firmware-update", "fw_download", undefined],
    ["firmware-auto-set", "set_auto_update_info", { enable: true, time: 180, random_range: 60 }],
    ["reboot", "device_reboot", { delay: 2 }],
    ["factory-reset", "device_reset", undefined],
    ["energy-rates-set", "set_electricity_price_config", { type: "constant", constant_price: 20 }],
    ["led-set", "set_led_info", { led_rule: "always" }],
    ["power-on-set", "set_device_info", { default_states: { type: "last_states", re_power_type: "always_on" } }],
    ["charge-guard-set", "set_charging_protect", {
      charging_enabled: true, charging_power: 5, charging_time: 1200, type: 0,
    }],
    ["power-protection-set", "set_protection_power", { enabled: true, protection_power: 450 }],
    ["time-set", "set_device_time", { timestamp: 1234, time_diff: -300, region: "America/Toronto" }],
  ] as const)("uses the app request for %s", async (operation, method, body) => {
    const fake = record();
    await featureCommand(device, operation, { ...opts, data: body && JSON.stringify(body) }, fake.connect);
    expect(fake.rpc).toHaveBeenCalledOnce();
    const wire = Object.fromEntries(Object.entries(body ?? {}).map(([key, value]) =>
      ["mode", "s_type", "e_type", "start_time_type", "end_time_type"].includes(key) && typeof value === "string"
        ? [key, value.toLowerCase()] : [key, value]));
    expect(fake.rpc.mock.calls[0]?.slice(0, 2)).toEqual([method, wire]);
  });

  it.each([
    ["schedule-delete", "remove_schedule_rules"],
    ["countdown-delete", "remove_countdown_rules"],
    ["away-delete", "remove_antitheft_rules"],
  ])("removes only the named rule via %s", async (operation, method) => {
    const fake = record();
    await featureCommand(device, operation, { ...opts, data: '{"id":"rule1"}' }, fake.connect);
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith(method, { remove_all: false, rule_list: [{ id: "rule1" }] }, undefined);
  });

  it("preserves the older Charge Guard body and does not contact the device for invalid limits", async () => {
    const fake = record();
    const value = { charging_enabled: true, charging_power: 1, charging_time: 60 };
    await featureCommand(device, "charge-guard-set", { ...opts, data: JSON.stringify({ ...value, type: null }) }, fake.connect);
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith("set_charging_protect", value, undefined);
    for (const invalid of [{ charging_power: 0 }, { charging_power: 101 }, { charging_time: 59 }, { type: 4 }]) {
      await expect(featureCommand(device, "charge-guard-set", {
        ...opts, data: JSON.stringify({ ...value, ...invalid }),
      }, fake.connect)).rejects.toThrow("Invalid charge-guard-set");
    }
    expect(fake.connect).toHaveBeenCalledOnce();
  });

  it("encodes a device alias and supplies both modern and XOR versions", async () => {
    const fake = record();
    await featureCommand(device, "rename-local", { ...opts, data: '{"name":"Lamp"}' }, fake.connect);
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith("set_device_info", { nickname: "TGFtcA==" },
      { module: "system", method: "set_dev_alias", params: { alias: "Lamp" } });
  });

  it.each([
    ["schedule", "schedule", { name: "Morning", enable: 1, repeat: 1, wday: [1, 1, 1, 1, 1, 1, 1],
      smin: 360, emin: 0, stime_opt: 0, etime_opt: -1, sact: 1 }],
    ["countdown", "count_down", { name: "Timer", enable: 1, act: 0, delay: 120 }],
    ["away", "anti_theft", { name: "Away", enable: 1, repeat: 1, wday: [1, 1, 1, 1, 1, 1, 1],
      smin: 360, emin: 480, stime_opt: 0, etime_opt: 0 }],
  ] as const)("uses the legacy %s module for list, add, edit and delete", async (name, module, args) => {
    const fake = record({ enable: 1, rule_list: [{ id: "rule" }] });
    await featureCommand(device, `legacy-${name}-list`, { json: true }, fake.connect);
    for (const [action, body] of [["add", args], ["edit", { ...args, id: "rule" }], ["delete", { id: "rule" }]]) {
      await featureCommand(device, `legacy-${name}-${action}`, { ...opts, data: JSON.stringify(body) }, fake.connect);
    }
    expect(fake.rpc.mock.calls.map(([, , rpc]) => rpc)).toEqual([
      { module, method: "get_rules", params: {} }, { module, method: "add_rule", params: args },
      { module, method: "edit_rule", params: { ...args, id: "rule" } },
      { module, method: "delete_rule", params: { id: "rule" } },
    ]);
  });

  it.each([
    ["matter-status", "get_commissioned_status", { status: 2, expired_time: 0,
      bind_fabrics: [{ fabric_index: 1, vendor_id: 123 }] }],
    ["capabilities", "component_nego", { component_list: [{ id: "energy_monitoring", ver_code: 2 }] }],
    ["wifi-scan", "get_wireless_scan_info", { ap_list: [{ ssid: "RGVtbw==", key_type: "wpa2_psk" }] }],
    ["cloud-link", "get_connect_cloud_state", { status: 0 }],
    ["time", "get_device_time", { timestamp: 1234, time_diff: -300 }],
    ["schedule-list", "get_schedule_rules", { rule_list: [{ id: "foo" }] }],
    ["countdown-list", "get_countdown_rules", { rule_list: [] }],
    ["away-list", "get_antitheft_rules", { rule_list: [] }],
    ["auto-off", "get_auto_off_config", { enable: false, delay_min: 30 }],
    ["next-event", "get_next_event", {}],
    ["brightness", "get_device_info", { brightness: 30 }],
    ["presets", "get_preset_rules", { brightness: [30, 40] }],
    ["fade", "get_on_off_gradually_info", { off_state: { duration: 3, enable: true } }],
    ["firmware", "get_latest_fw", { fw_ver: "1.2.3", need_to_upgrade: false }],
    ["firmware-progress", "get_fw_download_state", { status: 0, download_progress: 0 }],
    ["firmware-auto", "get_auto_update_info", { enable: true, time: 180, random_range: 60 }],
    ["energy", "get_energy_usage", { current_power: 6, today_energy: 5, month_energy: 10 }],
    ["watts", "get_current_power", { current_power: 12 }],
    ["meter", "get_emeter_data", { power_mw: 6000, voltage_mv: 120000, current_ma: 50 }],
    ["energy-rates", "get_electricity_price_config", { constant_price: 20, type: "constant" }],
    ["usage", "get_device_usage", { time_usage: { today: 10 } }],
    ["led", "get_led_info", { led_rule: "always" }],
    ["power-on", "get_device_info", { default_states: { type: "last_states" } }],
    ["overheat", "get_device_info", { overheat_status: "normal" }],
    ["charge-guard", "get_charging_protect", { charging_enabled: false, charging_power: 4, charging_time: 60 }],
    ["power-protection", "get_protection_power", { enabled: true, protection_power: 50 }],
    ["max-power", "get_max_power", { max_power: 1500 }],
    ["load-protection-state", "get_device_info", { charging_status: "not_charging", overcurrent_status: "normal" }],
    ["dimmer-calibration", "get_calibrate_brightness", { min_threshold: 10, max_threshold: 90 }],
  ] as const)("reads and validates %s", async (operation, method, reply) => {
    const fake = record(reply);
    await featureCommand(device, operation, { json: true, readOnly: true }, fake.connect);
    expect(fake.rpc.mock.calls[0]).toEqual([method, deviceFeatures[operation]?.defaults ?? {}, undefined]);
    fake.rpc.mockResolvedValueOnce(null);
    await expect(featureCommand(device, operation, { json: true }, fake.connect)).rejects.toThrow("Unexpected");
  });

  it("never outputs ecosystem pairing credentials", async () => {
    const fake = record({ setup_code: "fixture-code", setup_payload: "fixture-code" });
    await featureCommand(device, "matter-availability", { json: true }, fake.connect);
    expect(fake.output).toHaveBeenCalledWith(expect.stringContaining('"pairingAvailable": true'));
    expect(fake.output).not.toHaveBeenCalledWith(expect.stringContaining("fixture-code"));
    fake.rpc.mockResolvedValueOnce({ mfi_setup_code: "fixture-homekit-code", mfi_token_token: "fixture-token" });
    await featureCommand(device, "homekit-availability", { json: true }, fake.connect);
    expect(fake.output).not.toHaveBeenCalledWith(expect.stringContaining("fixture-homekit-code"));
  });

  it.each([["energy-history", "get_energy_data"], ["power-history", "get_power_data"]])(
    "passes the date window for %s", async (operation, method) => {
      const window = { start_timestamp: 1730000000, end_timestamp: 1730003600, interval: 60 };
      const fake = record({ ...window, data: [0, 5] });
      await featureCommand(device, operation, { json: true, data: JSON.stringify(window) }, fake.connect);
      expect(fake.rpc).toHaveBeenCalledExactlyOnceWith(method, window, undefined);
    },
  );

  it("blocks writes, previews without connecting, and refuses unconfirmed writes", async () => {
    const fake = record();
    for (const [name, feature] of Object.entries(deviceFeatures)) {
      if (!feature.write) continue;
      await expect(featureCommand(device, name, { ...opts, readOnly: true }, fake.connect)).rejects.toThrow("Read-only");
    }
    await featureCommand(device, "factory-reset", { ...opts, dryRun: true }, fake.connect);
    await featureCommand(device, "firmware-update", { ...opts, yes: false }, fake.connect);
    await expect(featureCommand(device, "brightness-set", { ...opts, data: '{"brightness":101}' }, fake.connect))
      .rejects.toThrow("Invalid brightness");
    expect(fake.connect).not.toHaveBeenCalled();
  });
});

describe("cloud device operations", () => {
  it("wraps a legacy relay request in the regional cloud envelope", async () => {
    const base = "http://127.0.0.1:9";
    vi.stubEnv("KASA_BASE_URL", base);
    vi.stubEnv("KASA_EMAIL", "test@example.test");
    vi.stubEnv("KASA_PASSWORD", "fixture-pass");
    vi.stubEnv("KASA_CLOUD_ACCESS_KEY", "fixture-access");
    vi.stubEnv("KASA_CLOUD_SIGNING_KEY", "fixture-signing");
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (request: string, init: RequestInit) => {
      const url = new URL(request);
      const envelope = (result: unknown) => Response.json({ error_code: 0, result });
      if (url.pathname.endsWith("getAccountStatusAndUrl")) return envelope({ appServerUrl: base });
      if (url.pathname.endsWith("/login")) return envelope({ token: "fixture" });
      if (url.pathname.endsWith("getDeviceList")) return envelope({ deviceList: [{
        deviceId: "legacy", deviceMac: device, deviceName: "Lamp", deviceType: "IOT.SMARTPLUGSWITCH",
        deviceModel: "HS103", status: 1, appServerUrl: base,
      }] });
      expect(url.pathname).toBe("/");
      expect(JSON.parse(String(init.body))).toEqual({ method: "passthrough", params: {
        deviceId: "legacy", requestData: '{"system":{"get_sysinfo":{}}}',
      } });
      return envelope({ responseData: '{"system":{"get_sysinfo":{"err_code":0,"relay_state":1}}}' });
    }));
    await featureCommand(device, "output", { json: true, viaCloud: true });
    expect(output).toHaveBeenCalledWith(expect.stringContaining('"device_on": true'));
  });

  it("reads and writes Charge Guard through a fake cloud relay", async () => {
    const base = "http://127.0.0.1:9";
    vi.stubEnv("KASA_BASE_URL", base);
    vi.stubEnv("KASA_EMAIL", "test@example.test");
    vi.stubEnv("KASA_PASSWORD", "fixture-pass");
    vi.stubEnv("KASA_CLOUD_ACCESS_KEY", "fixture-access");
    vi.stubEnv("KASA_CLOUD_SIGNING_KEY", "fixture-signing");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const before = { charging_enabled: false, charging_power: 4, charging_time: 60 };
    const after = { ...before, charging_enabled: true };
    const commands: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (request: string, init: RequestInit) => {
      const url = new URL(request);
      const envelope = (result: unknown) => Response.json({ error_code: 0, result });
      if (url.pathname.endsWith("getAccountStatusAndUrl")) return envelope({ appServerUrl: base });
      if (url.pathname.endsWith("/login")) return envelope({ token: "fixture" });
      if (url.pathname.endsWith("/getAccountInfo")) return envelope({});
      if (url.pathname.endsWith("getDeviceList")) return envelope({ deviceList: [{
        deviceId: "thing1", deviceMac: device, deviceModel: "EP25", deviceType: "SMART.KASAPLUG", status: 1,
      }] });
      expect(url.pathname).toBe("/api/v2/common/passthrough");
      const body = JSON.parse(String(init.body));
      expect(body.deviceId).toBe("thing1");
      commands.push(JSON.parse(body.requestData));
      return envelope({ responseData: JSON.stringify({ error_code: 0, result: before }) });
    }));
    await featureCommand(device, "charge-guard", { json: true, viaCloud: true });
    await featureCommand(device, "charge-guard-set", { ...opts, viaCloud: true, data: JSON.stringify(after) });
    expect(commands).toEqual([
      { method: "get_charging_protect", params: {} },
      { method: "set_charging_protect", params: after },
    ]);
  });

  it("reads and verifies a modern relay through its cloud shadow, then unbinds with a separate confirmed call", async () => {
    const base = "http://127.0.0.1:9";
    vi.stubEnv("KASA_BASE_URL", base);
    vi.stubEnv("KASA_EMAIL", "test@example.test");
    vi.stubEnv("KASA_PASSWORD", "fixture-pass");
    vi.stubEnv("KASA_CLOUD_ACCESS_KEY", "fixture-access");
    vi.stubEnv("KASA_CLOUD_SIGNING_KEY", "fixture-signing");
    vi.spyOn(console, "log").mockImplementation(() => {});
    let on = false;
    let bound = true;
    const writes: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (request: string, init: RequestInit) => {
      const url = new URL(request);
      const envelope = (result: unknown) => Response.json({ error_code: 0, result });
      const reply = (data: unknown) => Response.json(data);
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      switch (url.pathname) {
        case "/api/v2/account/getAccountStatusAndUrl": return envelope({ appServerUrl: base });
        case "/api/v2/account/login": return envelope({ token: "fixture-token" });
        case "/api/v2/account/getAccountInfo": return envelope({});
        case "/api/v2/common/getAppServiceUrl": return envelope({ serviceUrls: { "nbu.iot-app-server.app-v2": base } });
        case "/api/v2/common/getDeviceList": return envelope({ deviceList: bound ? [{
          deviceId: "thing1", deviceMac: device, deviceName: "Lamp", deviceType: "SMART.KASAPLUG",
          deviceModel: "EP25", status: 0,
        }] : [] });
        case "/api/v2/common/unbindDevice":
          expect(body).toEqual({ deviceId: "thing1", cloudUserName: "test@example.test" });
          bound = false;
          writes.push("unbind");
          return envelope({});
        case "/v1/things/shadows":
          return reply({ shadows: [{ thingName: "thing1", version: 19, state: { reported: { on } } }] });
        case "/v1/things/thing1/shadows":
          expect(init.method).toBe("PATCH");
          expect(body).toEqual({ version: 19, state: { desired: { on: true } } });
          on = true;
          writes.push("power");
          return reply({});
        case "/v1/things/thing1/firmwares/latest":
          expect(init.method).toBe("GET");
          return reply({ fw_ver: "1.0", need_to_upgrade: false, file_size: 0 });
        case "/v1/things/thing1/firmwares/process":
          expect(init.method).toBe("GET");
          return reply({ status: 0, download_progress: 0 });
        case "/v1/things/thing1/command/firmware-upgrade":
          expect(init.method).toBe("POST");
          writes.push("firmware");
          return new Response(null, { status: 204 });
        default: throw new Error("Unexpected cloud route");
      }
    }));
    await featureCommand(device, "output", { json: true, viaCloud: true });
    await featureCommand(device, "output-set", { ...opts, viaCloud: true, data: '{"on":true}' });
    await featureCommand(device, "firmware", { json: true, viaCloud: true });
    await featureCommand(device, "firmware-progress", { json: true, viaCloud: true });
    await featureCommand(device, "firmware-update", { ...opts, viaCloud: true });
    await unbindCommand(device, opts);
    expect(writes).toEqual(["power", "firmware", "unbind"]);
  });
});
