import { afterEach, expect, it, vi } from "vitest";
import { featureCommand } from "../src/cli/commands/features.js";

const target = "00:11:22:33:44:55";
const opts = { json: true, yes: true };
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  ["battery-low", "get_battery_detect_info", { is_low: false }],
  ["sensor-report-mode", "get_report_mode", { report_mode: "normal" }],
  ["humidity-comfort", "get_comfort_humidity_config", { min_humidity: 30, max_humidity: 70, notification: true }],
  ["temperature-comfort", "get_comfort_temp_config", { min_temp: 18, max_temp: 24, temp_unit: "celsius", notification: false }],
  ["inheritance-status", "get_inherit_info", { inherit_status: false }],
  ["hub-child-categories", "get_support_child_device_category", { device_category_list: [{ category: "sensor" }] }],
  ["temperature-correction", "get_temperature_correction", { offset: -2 }],
  ["temperature-records", "get_temperature_records", { temp_data: [-1000, 210] }],
  ["temperature-humidity-records", "get_temp_humidity_records",
    { local_time: 125, temp_unit: "celsius", past24h_temp: [209], past24h_humidity: [60] }],
  ["thermostat-schedule", "get_sc_schedule_info", { enable: true, mode: "everyday" }],
  ["thermostat-schedule-rules", "get_sc_schedule_rules", { schedule_list: [], start_index: 0, sum: 0 }, { start_index: 0 }],
  ["strip-light-effect", "get_lighting_effect", { enable: 1, id: "test", name: "Test", brightness: 80 }],
  ["strip-segment-effect", "get_segment_effect_rule", { enable: 0, id: "", name: "", brightness: 0 }],
  ["light-effect-rules", "get_dynamic_light_effect_rules", { rule_list: [], enable: true }, { start_index: 0 }],
  ["vacuum-clean-records", "getCleanRecords", { record_list: [], total_area: 5, total_number: 1, total_time: 60 }],
  ["vacuum-maps", "getMapInfo", { map_num: 1, current_map_id: 2, version: "LDS" }],
  ["auto-light", "get_auto_light_info", { enable: true, mode: "circadian" }],
  ["child-components", "get_child_device_component_list", { child_component_list: [], start_index: 0, sum: 0 }, { start_index: 0 }],
  ["meter-calibration", "get_emeter_vgain_igain", { igain: 3, vgain: 2 }],
  ["trigger-logs", "get_trigger_logs", { logs: [], start_id: 0, sum: 0 }, { start_id: 0 }],
  ["vacuum-battery", "getBatteryInfo", { battery_percentage: 50 }],
  ["vacuum-auto-empty", "getAutoDustCollection", { auto_dust_collection: 1 }],
  ["vacuum-bin", "getDustCollectionInfo", { auto_dust_collection: true, dust_collection_mode: 0 }],
  ["vacuum-carpet", "getCarpetClean", { carpet_clean_prefer: "boost" }],
  ["vacuum-lock", "getChildLockInfo", { child_lock_status: false }],
  ["vacuum-clean-settings", "getCleanAttr", { cistern: 2, clean_number: 1, suction: 2 }, { type: "global" }],
  ["vacuum-clean-progress", "getCleanInfo", { clean_area: 25, clean_percent: 80, clean_time: 200 }],
  ["vacuum-clean-status", "getCleanStatus", { clean_status: 3, is_mapping: false, is_relocating: false, is_working: true }],
  ["vacuum-status", "getVacStatus", { status: 6, err_status: [0] }],
  ["vacuum-mop", "getMopState", { mop_state: false }],
  ["vacuum-volume", "getVolume", { volume: 85 }],
  ["vacuum-area-unit", "getAreaUnit", { area_unit: 0 }],
  ["vacuum-voice", "getCurrentVoiceLanguage", { name: "2", version: 1 }],
  ["vacuum-quiet-hours", "getDoNotDisturb", { do_not_disturb: true, e_min: 480, s_min: 1320 }],
  ["vacuum-map-switching", "getAutoChangeMap", { auto_change_map: false }],
  ["vacuum-supplies", "getConsumablesInfo", { charge_contact_time: 0, edge_brush_time: 0, filter_time: 0,
    main_brush_lid_time: 0, rag_time: 0, roll_brush_time: 0, sensor_time: 0 }],
] as const)("reads %s with its verified request and reply fields", async (command, method, reply, params = undefined) => {
  const rpc = vi.fn(async () => reply);
  vi.spyOn(console, "log").mockImplementation(() => {});
  await featureCommand(target, command, { json: true }, async () => rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(method, params ?? {}, undefined);
});

it.each([
  ["alarm-settings", "get_alarm_configure", { type: "Doorbell Ring 1", duration: 30, volume: "low" }],
  ["alarm-tones", "get_support_alarm_type_list", { alarm_type_list: ["Doorbell Ring 1"] }],
  ["child-protection", "get_child_protection", { enable: true }],
  ["frost-protection", "get_frost_protection", { min_temp: 5, temp_unit: "celsius" }],
  ["strip-segments", "get_device_segment", { segment: 50 }],
  ["device-load", "get_device_load_info", { cur_load_num: 3, max_load_num: 64, load_level: "light" }],
  ["double-click", "get_double_click_info", { enable: false }],
])("reads %s using %s", async (command, method, reply) => {
  const rpc = vi.fn(async () => reply);
  const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
  await featureCommand(target, command, { json: true }, async () => rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(method, {}, undefined);
  expect(JSON.parse(consoleLog.mock.calls[0]![0])).toEqual(reply);
});

it.each([
  ["alarm-settings-set", "set_alarm_configure", { type: "Doorbell Ring 1", duration: 30, volume: "low" }, undefined],
  ["child-protection-set", "set_child_protection", { enable: false }, undefined],
  ["frost-protection-set", "set_device_info", { enable: true }, { frost_protection_on: true }],
  ["strip-segments-set", "set_device_segment", { segment: 12 }, undefined],
  ["alarm-stop", "stop_alarm", undefined, undefined],
  ["smart-strip-effect-set", "set_lighting_effect", { enable: 1, brightness: 80, type: "sequence",
    id: "test", name: "Test sequence", sequence: [[0, 100, 100]], custom: 1, transition: 500 }, undefined],
  ["hub-child-scan-start", "begin_scanning_child_device", undefined, undefined],
  ["hub-child-remove", "remove_child_device_list", { id: "device1" }, { child_device_list: [{ device_id: "device1" }] }],
  ["temperature-unit-set", "set_temperature_unit", { temp_unit: "celsius" }, undefined],
  ["light-effect-rule-set", "edit_dynamic_light_effect_rule",
    { id: "test", change_mode: "direct", change_time: 1000, color_status_list: [[100, 0, 30, 0]] }, undefined],
  ["light-effect-enable", "set_dynamic_light_effect_rule_enable", { enable: true, id: "test" }, undefined],
  ["color-preset-set", "edit_preset_rules", { index: 0, state: { brightness: 75, hue: 30, saturation: 80 } }, undefined],
  ["alarm-play", "play_alarm", { alarm_duration: 20, alarm_type: "Doorbell Ring 1", alarm_volume: "low" }, undefined],
  ["vacuum-locate", "playSelectAudio", undefined, { audio_type: "seek_me" }],
  ["vacuum-bin-set", "setDustCollectionInfo", { auto_dust_collection: true, dust_collection_mode: 2 }, undefined],
  ["vacuum-water-set", "setCleanAttr", { cistern: 2 }, { cistern: 2, type: "global" }],
  ["vacuum-clean", "setSwitchClean", undefined, { clean_mode: 0, clean_on: true, clean_order: true, force_clean: false }],
  ["vacuum-supply-reset", "resetConsumablesTime", { part: "edge_brush" }, { reset_list: ["edge_brush"] }],
  ["vacuum-pause", "setRobotPause", { pause: true }, undefined],
  ["vacuum-dock", "setSwitchCharge", { switch_charge: true }, undefined],
  ["vacuum-empty", "setSwitchDustCollection", undefined, { switch_dust_collection: true }],
  ["vacuum-carpet-set", "setCarpetClean", { enable: true }, { carpet_clean_prefer: "boost" }],
  ["vacuum-lock-set", "setChildLockInfo", { child_lock_status: true }, undefined],
  ["vacuum-volume-set", "setVolume", { volume: 30 }, undefined],
])("guards %s and sends %s", async (command, method, params, wire) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const rpc = vi.fn(async () => undefined);
  const connect = vi.fn(async () => rpc);
  const data = params && JSON.stringify(params);
  await featureCommand(target, command, { ...opts, data, dryRun: true }, connect);
  expect(connect).not.toHaveBeenCalled();
  await featureCommand(target, command, { ...opts, data }, connect);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(method, wire ?? params ?? {}, undefined);
});

it.each([
  ["legacy-meter", "emeter", "get_realtime", { power_mw: 5000, voltage_mv: 120000, current_ma: 60 }],
  ["legacy-bulb-meter", "smartlife.iot.common.emeter", "get_realtime", { power: 5, voltage: 120, current: 0.06 }],
  ["legacy-meter-days", "emeter", "get_daystat", { day_list: [] }, { year: 2024, month: 2 }],
  ["legacy-meter-months", "emeter", "get_monthstat", { month_list: [] }, { year: 2024 }],
  ["legacy-bulb-meter-days", "smartlife.iot.common.emeter", "get_daystat", { day_list: [] }, { year: 2024, month: 2 }],
  ["legacy-bulb-meter-months", "smartlife.iot.common.emeter", "get_monthstat", { month_list: [] }, { year: 2024 }],
  ["legacy-time", "time", "get_time", { year: 2024, month: 2, mday: 17, hour: 9, min: 30, sec: 0 }],
  ["legacy-zone", "time", "get_timezone", { index: 1 }],
  ["legacy-bulb-time", "smartlife.iot.common.timesetting", "get_time", { year: 2024, month: 2, mday: 17, hour: 9, min: 30, sec: 0 }],
  ["legacy-bulb-zone", "smartlife.iot.common.timesetting", "get_timezone", { index: 1 }],
  ["legacy-cloud-link", "cnCloud", "get_info", { binded: 1, cld_connection: 1 }],
  ["legacy-bulb-cloud-link", "smartlife.iot.common.cloud", "get_info", { binded: 1, cld_connection: 0 }],
  ["legacy-bulb-light-state", "smartlife.iot.smartbulb.lightingservice", "get_light_state", { on_off: 1, brightness: 65 }],
  ["legacy-strip-light-state", "smartlife.iot.lightStrip", "get_light_state", { on_off: 1, hue: 180 }],
  ["legacy-ambient-config", "smartlife.iot.LAS", "get_config", { devs: [{ index: 0, enable: 1, value: 60 }], ver: 1 }],
  ["legacy-motion-config", "smartlife.iot.PIR", "get_config", {
    cold_time: 60000, enable: 1, trigger_index: 0, min_adc: 0, max_adc: 4000,
  }],
  ["legacy-dimmer-config", "smartlife.iot.dimmer", "get_dimmer_parameters",
    { fadeOffTime: 1000, fadeOnTime: 1000, gentleOffTime: 10000, gentleOnTime: 3000, minThreshold: 9, rampRate: 30 }],
  ["legacy-dimmer-startup", "smartlife.iot.dimmer", "get_default_behavior",
    { hard_on: { mode: "last_status" }, soft_on: { mode: "last_status" } }],
  ["legacy-bulb-startup", "smartlife.iot.smartbulb.lightingservice", "get_default_behavior",
    { hard_on: { mode: "last_status" }, soft_on: { mode: "last_status" } }],
  ["legacy-strip-startup", "smartlife.iot.lightStrip", "get_default_behavior",
    { hard_on: { mode: "last_status" }, soft_on: { mode: "last_status" } }],
  ["legacy-bulb-specs", "smartlife.iot.smartbulb.lightingservice", "get_light_details",
    { max_lumens: 800, min_voltage: 100, max_voltage: 120, wattage: 10 }],
  ["legacy-strip-specs", "smartlife.iot.lightStrip", "get_light_details",
    { max_lumens: 800, min_voltage: 100, max_voltage: 120, wattage: 10 }],
  ["legacy-ambient-dark", "smartlife.iot.LAS", "get_dark_status", { bDark: 1 }],
  ["legacy-usage-days", "schedule", "get_daystat", { day_list: [] }, { year: 2024, month: 2 }],
  ["legacy-usage-months", "schedule", "get_monthstat", { month_list: [] }, { year: 2024 }],
  ["legacy-bulb-usage-days", "smartlife.iot.common.schedule", "get_daystat", { day_list: [] }, { year: 2024, month: 2 }],
  ["legacy-bulb-usage-months", "smartlife.iot.common.schedule", "get_monthstat", { month_list: [] }, { year: 2024 }],
  ["legacy-ambient", "smartlife.iot.LAS", "get_current_brt", { value: 52 }],
  ["legacy-ambient-raw", "smartlife.iot.LAS", "get_adc_value", { value: 210 }],
  ["legacy-motion-raw", "smartlife.iot.PIR", "get_adc_value", { value: 400 }],
] as const)("uses the verified legacy module for %s", async (command, module, method, reply, data = undefined) => {
  const rpc = vi.fn(async () => ({ ...reply, extra_field: "not printed" }));
  const consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
  await featureCommand(target, command, { json: true, data: data && JSON.stringify(data) }, async () => rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(method, data ?? {}, { module, method, params: data ?? {} });
  expect(JSON.parse(consoleLog.mock.calls[0]![0])).toEqual(reply);
});

it.each([
  ["legacy-ambient-enable", "smartlife.iot.LAS", "set_enable", { enable: true }, { enable: 1 }],
  ["legacy-motion-enable", "smartlife.iot.PIR", "set_enable", { enable: false }, { enable: 0 }],
  ["legacy-bulb-rename", "smartlife.iot.common.system", "set_dev_alias", { alias: "Lamp" }, { alias: "Lamp" }],
  ["legacy-ambient-limit", "smartlife.iot.LAS", "set_brt_level", { value: 60 }, { index: 0, value: 60 }],
  ["legacy-motion-range", "smartlife.iot.PIR", "set_trigger_sens", { index: 2 }, { index: 2 }],
  ["legacy-dim-transition", "smartlife.iot.dimmer", "set_dimmer_transition", { brightness: 50, duration: 400 },
    { brightness: 50, duration: 400 }],
  ["legacy-bulb-preset-set", "smartlife.iot.smartbulb.lightingservice", "set_preferred_state",
    { index: 1, brightness: 30 }, { index: 1, brightness: 30 }],
  ["legacy-strip-preset-set", "smartlife.iot.lightStrip", "set_preferred_state",
    { index: 1, brightness: 30 }, { index: 1, brightness: 30 }],
  ["legacy-time-zone-set", "time", "set_timezone", { index: 25, year: 2024, month: 1, mday: 8, hour: 0, min: 0, sec: 0 },
    { index: 25, year: 2024, month: 1, mday: 8, hour: 0, min: 0, sec: 0 }],
  ["legacy-bulb-zone-set", "smartlife.iot.common.timesetting", "set_timezone", { index: 25, year: 2024, month: 1, mday: 8, hour: 0, min: 0, sec: 0 },
    { index: 25, year: 2024, month: 1, mday: 8, hour: 0, min: 0, sec: 0 }],
  ["legacy-cloud-server-set", "cnCloud", "set_server_url", { server: "devs.tplinkcloud.com" },
    { server: "devs.tplinkcloud.com" }],
  ["legacy-bulb-cloud-server-set", "smartlife.iot.common.cloud", "set_server_url", { server: "devs.tplinkcloud.com" },
    { server: "devs.tplinkcloud.com" }],
  ["legacy-bulb-startup-set", "smartlife.iot.smartbulb.lightingservice", "set_default_behavior",
    { hard_on: { mode: "last_status" }, soft_on: { mode: "last_status" } },
    { hard_on: { mode: "last_status" }, soft_on: { mode: "last_status" } }],
  ["legacy-strip-startup-set", "smartlife.iot.lightStrip", "set_default_behavior",
    { hard_on: { mode: "last_status" }, soft_on: { mode: "last_status" } },
    { hard_on: { mode: "last_status" }, soft_on: { mode: "last_status" } }],
  ["legacy-mac-set", "system", "set_mac_addr", { mac: "02:11:22:33:44:55" }, { mac: "02:11:22:33:44:55" }],
  ["legacy-ramp-rate", "smartlife.iot.dimmer", "set_button_ramp_rate", { rampRate: 20 }, { rampRate: 20 }],
  ["legacy-minimum-brightness", "smartlife.iot.dimmer", "calibrate_brightness", { minThreshold: 15 }, { minThreshold: 15 }],
  ["legacy-motion-timeout", "smartlife.iot.PIR", "set_cold_time", { cold_time: 60 }, { cold_time: 60 }],
  ["legacy-fade-on", "smartlife.iot.dimmer", "set_fade_on_time", { fadeTime: 600 }, { fadeTime: 600 }],
  ["legacy-fade-off", "smartlife.iot.dimmer", "set_fade_off_time", { fadeTime: 600 }, { fadeTime: 600 }],
  ["legacy-gentle-on", "smartlife.iot.dimmer", "set_gentle_on_time", { duration: 600 }, { duration: 600 }],
  ["legacy-gentle-off", "smartlife.iot.dimmer", "set_gentle_off_time", { duration: 600 }, { duration: 600 }],
])("previews and guards the legacy write %s", async (command, module, method, data, params) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const rpc = vi.fn(async () => undefined);
  const connect = vi.fn(async () => rpc);
  await expect(featureCommand(target, command, { ...opts, data: JSON.stringify(data), readOnly: true }, connect)).rejects.toThrow();
  await featureCommand(target, command, { ...opts, data: JSON.stringify(data), dryRun: true }, connect);
  expect(connect).not.toHaveBeenCalled();
  await featureCommand(target, command, { ...opts, data: JSON.stringify(data) }, connect);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(method, data, { module, method, params });
});


it.each([
  ["schedule", "schedule"],
  ["away", "anti_theft"],
  ["bulb-countdown", "countdown"],
  ["plug-countdown", "count_down"],
  ["bulb-schedule", "smartlife.iot.common.schedule"],
  ["bulb-away", "smartlife.iot.common.anti_theft"],
])("routes legacy %s rule operations to the right module", async (command, module) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const rpc = vi.fn(async () => ({ type: -1, rule_list: [{ id: "rule1" }] }));
  const connect = vi.fn(async () => rpc);
  await featureCommand(target, `legacy-${command}-next`, { json: true }, connect);
  await featureCommand(target, `legacy-${command}-enable`, { ...opts, data: '{"enable":true}' }, connect);
  await featureCommand(target, `legacy-${command}-clear`, { ...opts, dryRun: true }, connect);
  await featureCommand(target, `legacy-${command}-clear`, opts, connect);
  expect(rpc.mock.calls).toEqual([
    ["get_next_action", {}, { module, method: "get_next_action", params: {} }],
    ["set_overall_enable", { enable: true }, { module, method: "set_overall_enable", params: { enable: true } }],
    ["delete_all_rules", {}, { module, method: "delete_all_rules", params: {} }],
  ]);
  if (["bulb-countdown", "bulb-schedule", "bulb-away"].includes(command)) {
    await featureCommand(target, `legacy-${command}-list`, { json: true }, connect);
    await featureCommand(target, `legacy-${command}-delete`, { ...opts, data: '{"id":"rule1"}' }, connect);
    expect(rpc.mock.calls.slice(-2)).toEqual([
      ["get_rules", {}, { module, method: "get_rules", params: {} }],
      ["delete_rule", { id: "rule1" }, { module, method: "delete_rule", params: { id: "rule1" } }],
    ]);
  }
});

it.each([
  ["legacy-time-set", "time"], ["legacy-bulb-time-set", "smartlife.iot.common.timesetting"],
])("validates the calendar date for %s", async (command, module) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const rpc = vi.fn(async () => undefined);
  const connect = vi.fn(async () => rpc);
  const time = { year: 2024, month: 2, mday: 29, hour: 0, min: 0, sec: 0 };
  await expect(featureCommand(target, command, { ...opts, data: JSON.stringify({ ...time, year: 2023 }) }, connect))
    .rejects.toThrow("Invalid");
  expect(connect).not.toHaveBeenCalled();
  await featureCommand(target, command, { ...opts, data: JSON.stringify(time) }, connect);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("set_time", time, { module, method: "set_time", params: time });
});

it.each([
  ["legacy-cloud-unbind", "cnCloud", "unbind"],
  ["legacy-bulb-cloud-unbind", "smartlife.iot.common.cloud", "unbind"],
  ["legacy-meter-clear", "emeter", "erase_emeter_stat"],
  ["legacy-bulb-meter-clear", "smartlife.iot.common.emeter", "erase_emeter_stat"],
  ["legacy-usage-clear", "schedule", "erase_runtime_stat"],
  ["legacy-bulb-usage-clear", "smartlife.iot.common.schedule", "erase_runtime_stat"],
])("requires consent and only clears the named history with %s", async (command, module, method) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const rpc = vi.fn(async () => undefined);
  const connect = vi.fn(async () => rpc);
  await featureCommand(target, command, { ...opts, dryRun: true }, connect);
  expect(connect).not.toHaveBeenCalled();
  await featureCommand(target, command, opts, connect);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(method, {}, { module, method, params: {} });
});

it.each([
  ["hub-child-scan-results", "get_scan_child_device_list", { scan_list: [{ category: "sensor" }] },
    { scan_list: [{ category: "sensor" }] }, { child_device_list: [{ device_id: "test", device_model: "Demo" }] }],
  ["vacuum-map-rooms", "getMapData", { map_id: 2 }, { map_id: 2, type: 0 }, { area_list: [], map_id: 2 }],
])("validates query fields for %s", async (command, method, input, params, reply) => {
  const rpc = vi.fn(async () => reply);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await featureCommand(target, command, { json: true, data: JSON.stringify(input) }, async () => rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(method, params, undefined);
  expect(JSON.parse(log.mock.calls[0]![0])).toEqual(reply);
});

it("lists child IDs without printing unrelated device data", async () => {
  const reply = { start_index: 0, sum: 1,
    child_device_list: [{ device_id: "sensor1", category: "sensor", password: "fixture" }] };
  const rpc = vi.fn(async () => reply);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await featureCommand(target, "hub-children", { json: true }, async () => rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_child_device_list", { start_index: 0 }, undefined);
  expect(JSON.parse(log.mock.calls[0]![0])).toEqual({
    start_index: 0, sum: 1, child_device_list: [{ device_id: "sensor1", category: "sensor" }],
  });
});

it.each([
  ["legacy-cloud-firmware", "cnCloud"],
  ["legacy-bulb-cloud-firmware", "smartlife.iot.common.cloud"],
])("counts firmware choices for %s without printing download URLs", async (command, module) => {
  const rpc = vi.fn(async () => ({ fw_list: [{ url: "https://example.test/private" }] }));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await featureCommand(target, command, { json: true }, async () => rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_intl_fw_list", {}, { module, method: "get_intl_fw_list", params: {} });
  expect(JSON.parse(log.mock.calls[0]![0])).toEqual({ count: 1 });
});

it("pairs only the child named in a verified hub scan", async () => {
  const candidate = { device_id: "sensor1", category: "sensor", extra: "fixture" };
  const rpc = vi.fn()
    .mockResolvedValueOnce({ child_device_list: [{ ...candidate, device_id: "other" }] })
    .mockResolvedValueOnce({ child_device_list: [candidate, { device_id: "other" }] });
  const connect = vi.fn(async () => rpc);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const data = JSON.stringify({ id: "sensor1", scan_list: [{ category: "sensor" }] });
  await featureCommand(target, "hub-child-add", { ...opts, data, dryRun: true }, connect);
  expect(connect).not.toHaveBeenCalled();
  await expect(featureCommand(target, "hub-child-add", { ...opts, data }, connect)).rejects.toThrow("matching child");
  await featureCommand(target, "hub-child-add", { ...opts, data }, connect);
  expect(rpc.mock.calls[2]).toEqual(["add_child_device_list", { child_device_list: [candidate] }]);
});

it.each([
  ["legacy-cloud-bind", "cnCloud"],
  ["legacy-bulb-cloud-bind", "smartlife.iot.common.cloud"],
])("uses the local account store for %s without printing credentials", async (command, module) => {
  const rpc = vi.fn(async () => undefined);
  const connect = vi.fn(async () => rpc);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const credentials = { username: "owner@example.test", password: "fake-password" };
  vi.stubEnv("KASA_EMAIL", credentials.username);
  vi.stubEnv("KASA_PASSWORD", credentials.password);
  await expect(featureCommand(target, command, { ...opts, viaCloud: true }, connect)).rejects.toThrow("local");
  await featureCommand(target, command, { ...opts, dryRun: true }, connect);
  expect(connect).not.toHaveBeenCalled();
  await featureCommand(target, command, opts, connect);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("bind", credentials, { module, method: "bind", params: credentials });
  expect(JSON.stringify(log.mock.calls)).not.toContain(credentials.password);
});
