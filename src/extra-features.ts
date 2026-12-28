import { z } from "zod";
import { ConfigError } from "./errors.js";
import type { Feature } from "./device-features.js";

const flag = z.boolean();
const toggle = z.union([z.literal(0), z.literal(1)]);
const int = (min: number, max: number) => z.number().int().min(min).max(max);
const natural = z.number().int().nonnegative();
const set = (method: string, input: Feature["input"], params?: Feature["params"]): Feature =>
  ({ method, input, params, write: true });
const get = (method: string, output: z.ZodType): Feature => ({ method, output });
const oldGet = (module: string, method: string, output: z.ZodType, input?: Feature["input"]): Feature => ({
  method, input, output, legacyOnly: true, legacy: (params) => ({ module, method, params }),
});
const oldSet = (module: string, method: string, input: Feature["input"], encode?: Feature["params"]): Feature => ({
  method, input, write: true, legacyOnly: true, legacy: (body) => ({ module, method, params: encode?.(body) ?? body }),
});

const duration = int(0, 600);
const volume = z.enum(["low", "normal", "high"]);
const tone = z.string().trim().min(1).max(64);
const alarm = z.object({ duration, type: tone, volume });
const powerReading = z.union([
  z.object({ power_mw: z.number(), voltage_mv: natural, current_ma: natural, total_wh: natural.optional() }),
  z.object({ power: z.number(), voltage: z.number().nonnegative(), current: z.number().nonnegative(),
    total: z.number().nonnegative().optional() }),
]);
const dayStats = z.object({ day_list: z.array(z.object({ day: int(1, 31), year: natural, month: int(1, 12),
  energy_wh: natural.optional(), energy: z.number().optional(), time: natural.optional() })) });
const monthStats = z.object({ month_list: z.array(z.object({ year: natural, month: int(1, 12),
  energy_wh: natural.optional(), energy: z.number().optional(), time: natural.optional() })) });
const year = int(2000, 2100);
const month = int(1, 12);
const dayQuery = z.strictObject({ year, month });
const monthQuery = z.strictObject({ year });
const enabled = z.strictObject({ enable: flag });
const sensorAdc = z.object({ value: natural });
const legacyTime = z.object({ year, month, mday: int(1, 31), hour: int(0, 23), min: int(0, 59), sec: int(0, 59) });
const legacyZone = z.object({ index: natural, dst_offset: z.number().int().optional(), tz_str: z.string().optional() });
const lighting = z.object({ on_off: toggle, brightness: int(0, 100).optional(),
  hue: int(0, 360).optional(), saturation: int(0, 100).optional(), color_temp: int(0, 10000).optional() });
const cloudLink = z.object({ binded: toggle, cld_connection: toggle });
const range = z.strictObject({ fadeTime: int(0, 10000) });
const gentle = z.strictObject({ duration: int(0, 120000) });

const ruleId = z.strictObject({ id: z.string().trim().min(1).max(128) });
const legacyRules = z.object({ rule_list: z.array(z.object({ id: z.string(), name: z.string().optional(), enable: toggle.optional() })) });
const nextAction = z.object({ type: z.number().int(), id: z.string().optional(), time: natural.optional() });
const legacyRuleModules = {
  schedule: "schedule",
  away: "anti_theft",
  "bulb-countdown": "countdown",
  "plug-countdown": "count_down",
  "bulb-schedule": "smartlife.iot.common.schedule",
  "bulb-away": "smartlife.iot.common.anti_theft",
};
const ruleOperations = Object.fromEntries(Object.entries(legacyRuleModules).flatMap(([name, module]) => [
  [`legacy-${name}-next`, oldGet(module, "get_next_action", nextAction)],
  [`legacy-${name}-enable`, oldSet(module, "set_overall_enable", enabled)],
  [`legacy-${name}-clear`, oldSet(module, "delete_all_rules", undefined)],
  ...(!["schedule", "away", "plug-countdown"].includes(name) ? [
    [`legacy-${name}-list`, oldGet(module, "get_rules", legacyRules)],
    [`legacy-${name}-delete`, oldSet(module, "delete_rule", ruleId)],
  ] : []),
]));
const validClock = legacyTime.strict().refine(({ year, month, mday }) =>
  new Date(Date.UTC(year, month - 1, mday)).getUTCMonth() === month - 1);
const childComponents = z.object({ child_component_list: z.array(z.object({
  device_id: z.string(), component_list: z.array(z.object({ id: z.string(), ver_code: natural })),
})), start_index: natural, sum: natural });

const deviceId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const category = z.object({ category: z.string().regex(/^[A-Za-z0-9_.-]{1,96}$/) });
const categories = z.object({ device_category_list: z.array(category) });
const scannedChild = z.object({ device_id: deviceId, device_model: z.string().optional(), category: z.string().optional() });
const scanCategories = z.array(category.strict()).min(1).max(30);
const scannedChildren = z.object({ child_device_list: z.array(scannedChild) });
const effectId = z.string().max(128);
const lightEffect = z.object({ enable: toggle, id: effectId, name: z.string(), brightness: int(0, 100) });
const circadianColor = z.tuple([int(0, 100), int(0, 360), int(0, 100), int(0, 10000)]);
const colorRule = z.strictObject({ id: deviceId, change_mode: z.enum(["direct", "bln"]),
  change_time: int(1, 60000), color_status_list: z.array(circadianColor).min(1).max(32) });
const lightPreset = z.strictObject({ brightness: int(1, 100), color_temp: int(0, 10000).optional(),
  hue: int(0, 360).optional(), saturation: int(0, 100).optional() });
const lifeCounter = z.enum(["charge_contact", "edge_brush", "filter", "main_brush_lid", "rag", "roll_brush", "sensor"]);
const clockMinutes = int(0, 1439);
const tempUnit = z.enum(["celsius", "fahrenheit"]);
const temps = z.array(z.number());
const bulbDetails = z.object({ max_lumens: natural, min_voltage: natural, max_voltage: natural, wattage: z.number() });
const startingMode = z.object({ mode: z.string() });
const startup = z.object({ hard_on: startingMode, soft_on: startingMode, re_power_type: z.string().optional() });
const powerMode = z.strictObject({
  mode: z.enum(["last_status", "customize_preset", "circadian"]), index: int(0, 19).optional(),
  brightness: int(1, 100).optional(), color_temp: int(0, 10000).optional(),
  hue: int(0, 360).optional(), saturation: int(0, 100).optional(),
});
const lightStartup = z.strictObject({ hard_on: powerMode, soft_on: powerMode });
const tplinkServer = z.strictObject({
  server: z.string().toLowerCase().regex(/^(?:https:\/\/)?(?:[a-z0-9-]+\.)*tplinkcloud\.com\/?$/),
});
const mac = z.string().regex(/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i)
  .refine((value) => (Number.parseInt(value.slice(0, 2), 16) & 1) === 0 && !/^00(?::00){5}$/.test(value));
export const extraFeatures: Record<string, Feature> = {
  ...ruleOperations,
  "auto-light": get("get_auto_light_info", z.object({ enable: flag, mode: z.string() })),
  "child-components": { ...get("get_child_device_component_list", childComponents), defaults: { start_index: 0 } },
  "meter-calibration": get("get_emeter_vgain_igain", z.object({ igain: z.number(), vgain: z.number() })),
  "trigger-logs": { ...get("get_trigger_logs", z.object({ logs: z.array(z.object({
    id: natural, eventId: z.string(), timestamp: natural, event: z.string(),
  })), start_id: natural, sum: natural })), defaults: { start_id: 0 } },
  "legacy-ambient-config": oldGet("smartlife.iot.LAS", "get_config", z.object({
    devs: z.array(z.object({ enable: toggle.optional(), index: natural.optional(), value: natural.optional() }).optional()),
    ver: natural.optional(),
  })),
  "legacy-ambient-limit": oldSet("smartlife.iot.LAS", "set_brt_level", z.strictObject({ value: int(0, 100) }),
    ({ value }) => ({ index: 0, value })),
  "legacy-motion-range": oldSet("smartlife.iot.PIR", "set_trigger_sens", z.strictObject({ index: int(0, 2) })),
  "legacy-dim-transition": oldSet("smartlife.iot.dimmer", "set_dimmer_transition",
    z.strictObject({ brightness: int(0, 100), duration: int(1, 120000) })),
  "legacy-time-zone-set": oldSet("time", "set_timezone", legacyTime.strict().extend({ index: int(0, 127) })),
  "legacy-bulb-zone-set": oldSet("smartlife.iot.common.timesetting", "set_timezone",
    legacyTime.strict().extend({ index: int(0, 127) })),
  "legacy-bulb-preset-set": oldSet("smartlife.iot.smartbulb.lightingservice", "set_preferred_state",
    lightPreset.extend({ index: int(0, 19) })),
  "legacy-strip-preset-set": oldSet("smartlife.iot.lightStrip", "set_preferred_state",
    lightPreset.extend({ index: int(0, 19) })),
  "legacy-cloud-bind": { ...oldSet("cnCloud", "bind", undefined), localAccount: true },
  "legacy-bulb-cloud-bind": { ...oldSet("smartlife.iot.common.cloud", "bind", undefined), localAccount: true },
  "legacy-cloud-server-set": oldSet("cnCloud", "set_server_url", tplinkServer),
  "legacy-bulb-cloud-server-set": oldSet("smartlife.iot.common.cloud", "set_server_url", tplinkServer),
  "legacy-bulb-startup-set": oldSet("smartlife.iot.smartbulb.lightingservice", "set_default_behavior", lightStartup),
  "legacy-strip-startup-set": oldSet("smartlife.iot.lightStrip", "set_default_behavior", lightStartup),
  "legacy-mac-set": oldSet("system", "set_mac_addr", z.strictObject({ mac })),
  "legacy-cloud-unbind": oldSet("cnCloud", "unbind", undefined),
  "legacy-bulb-cloud-unbind": oldSet("smartlife.iot.common.cloud", "unbind", undefined),
  "legacy-cloud-firmware": oldGet("cnCloud", "get_intl_fw_list", z.object({
    fw_list: z.array(z.unknown()),
  }).transform(({ fw_list }) => ({ count: fw_list.length }))),
  "legacy-bulb-cloud-firmware": oldGet("smartlife.iot.common.cloud", "get_intl_fw_list", z.object({
    fw_list: z.array(z.unknown()),
  }).transform(({ fw_list }) => ({ count: fw_list.length }))),
  "legacy-motion-config": oldGet("smartlife.iot.PIR", "get_config", z.object({
    cold_time: natural, enable: toggle, trigger_index: natural, min_adc: natural, max_adc: natural,
  })),
  "legacy-dimmer-config": oldGet("smartlife.iot.dimmer", "get_dimmer_parameters", z.object({
    fadeOffTime: natural, fadeOnTime: natural, gentleOffTime: natural, gentleOnTime: natural,
    minThreshold: natural, rampRate: natural,
  })),
  "legacy-dimmer-startup": oldGet("smartlife.iot.dimmer", "get_default_behavior", startup),
  "legacy-bulb-startup": oldGet("smartlife.iot.smartbulb.lightingservice", "get_default_behavior", startup),
  "legacy-strip-startup": oldGet("smartlife.iot.lightStrip", "get_default_behavior", startup),
  "legacy-bulb-specs": oldGet("smartlife.iot.smartbulb.lightingservice", "get_light_details", bulbDetails),
  "legacy-strip-specs": oldGet("smartlife.iot.lightStrip", "get_light_details", bulbDetails),
  "legacy-bulb-rename": oldSet("smartlife.iot.common.system", "set_dev_alias", z.strictObject({ alias: tone })),
  "legacy-time-set": oldSet("time", "set_time", validClock),
  "legacy-bulb-time-set": oldSet("smartlife.iot.common.timesetting", "set_time", validClock),
  "legacy-ramp-rate": oldSet("smartlife.iot.dimmer", "set_button_ramp_rate", z.strictObject({ rampRate: int(10, 50) })),
  "legacy-minimum-brightness": oldSet("smartlife.iot.dimmer", "calibrate_brightness",
    z.strictObject({ minThreshold: int(0, 51) })),
  "legacy-ambient-dark": oldGet("smartlife.iot.LAS", "get_dark_status", z.object({ bDark: z.union([toggle, flag]) })),
  "legacy-motion-timeout": oldSet("smartlife.iot.PIR", "set_cold_time", z.strictObject({ cold_time: int(1, 3600000) })),
  "legacy-meter-clear": oldSet("emeter", "erase_emeter_stat", undefined),
  "legacy-bulb-meter-clear": oldSet("smartlife.iot.common.emeter", "erase_emeter_stat", undefined),
  "legacy-usage-clear": oldSet("schedule", "erase_runtime_stat", undefined),
  "legacy-bulb-usage-clear": oldSet("smartlife.iot.common.schedule", "erase_runtime_stat", undefined),
  "legacy-usage-days": oldGet("schedule", "get_daystat", dayStats, dayQuery),
  "legacy-usage-months": oldGet("schedule", "get_monthstat", monthStats, monthQuery),
  "legacy-bulb-usage-days": oldGet("smartlife.iot.common.schedule", "get_daystat", dayStats, dayQuery),
  "legacy-bulb-usage-months": oldGet("smartlife.iot.common.schedule", "get_monthstat", monthStats, monthQuery),
  "vacuum-battery": get("getBatteryInfo", z.object({ battery_percentage: int(0, 100) })),
  "vacuum-auto-empty": get("getAutoDustCollection", z.object({ auto_dust_collection: z.union([toggle, flag]) })),
  "vacuum-bin": get("getDustCollectionInfo", z.object({ auto_dust_collection: flag, dust_collection_mode: natural })),
  "vacuum-carpet": get("getCarpetClean", z.object({ carpet_clean_prefer: z.string() })),
  "vacuum-carpet-set": set("setCarpetClean", enabled, ({ enable }) => ({ carpet_clean_prefer: enable ? "boost" : "normal" })),
  "vacuum-lock": get("getChildLockInfo", z.object({ child_lock_status: flag })),
  "vacuum-lock-set": set("setChildLockInfo", z.strictObject({ child_lock_status: flag })),
  "vacuum-clean-settings": { ...get("getCleanAttr", z.object({
    cistern: natural, clean_number: natural, suction: natural,
  })), defaults: { type: "global" } },
  "vacuum-clean-progress": get("getCleanInfo", z.object({ clean_area: natural, clean_percent: int(0, 100), clean_time: natural })),
  "vacuum-clean-status": get("getCleanStatus", z.object({ clean_status: natural, is_mapping: flag,
    is_relocating: flag, is_working: flag })),
  "vacuum-status": get("getVacStatus", z.object({ status: natural, err_status: z.array(natural) })),
  "vacuum-mop": get("getMopState", z.object({ mop_state: flag })),
  "vacuum-volume": get("getVolume", z.object({ volume: int(0, 100) })),
  "vacuum-volume-set": set("setVolume", z.strictObject({ volume: int(0, 100) })),
  "vacuum-area-unit": get("getAreaUnit", z.object({ area_unit: natural })),
  "vacuum-voice": get("getCurrentVoiceLanguage", z.object({ name: z.string(), version: natural })),
  "vacuum-quiet-hours": get("getDoNotDisturb", z.object({ do_not_disturb: flag, e_min: int(0, 1439), s_min: int(0, 1439) })),
  "vacuum-map-switching": get("getAutoChangeMap", z.object({ auto_change_map: flag })),
  "vacuum-supplies": get("getConsumablesInfo", z.object({ charge_contact_time: natural, edge_brush_time: natural,
    filter_time: natural, main_brush_lid_time: natural.optional(), rag_time: natural.optional(),
    roll_brush_time: natural, sensor_time: natural.optional() })),
  "vacuum-pause": set("setRobotPause", z.strictObject({ pause: flag })),
  "vacuum-dock": set("setSwitchCharge", z.strictObject({ switch_charge: flag })),
  "vacuum-empty": set("setSwitchDustCollection", undefined, () => ({ switch_dust_collection: true })),
  "hub-children": { ...get("get_child_device_list", z.object({ start_index: natural, sum: natural,
    child_device_list: z.array(z.object({ device_id: deviceId, category: z.string().optional(), model: z.string().optional() })),
  })), input: z.strictObject({ start_index: natural.default(0) }).default({ start_index: 0 }) },
  "battery-low": get("get_battery_detect_info", z.object({ is_low: flag })),
  "sensor-report-mode": get("get_report_mode", z.object({ report_mode: z.string() })),
  "humidity-comfort": get("get_comfort_humidity_config", z.object({
    min_humidity: int(0, 100), max_humidity: int(0, 100), notification: flag,
  })),
  "temperature-comfort": get("get_comfort_temp_config", z.object({
    min_temp: z.number(), max_temp: z.number(), temp_unit: tempUnit, notification: flag,
  })),
  "inheritance-status": get("get_inherit_info", z.object({ inherit_status: flag }).nullable()),
  "smart-strip-effect-set": set("set_lighting_effect", lightEffect.strict().extend({
    custom: toggle, type: z.enum(["sequence", "static", "random"]), transition: natural,
    direction: natural.optional(), duration: natural.optional(), expansion_strategy: natural.optional(),
    repeat_times: natural.optional(), segment_length: natural.optional(), spread: natural.optional(),
    sequence: z.array(z.tuple([int(0, 360), int(0, 100), int(0, 100)])).min(1).max(100),
  })),
  "hub-child-categories": get("get_support_child_device_category", categories),
  "hub-child-scan-start": { method: "begin_scanning_child_device", write: true },
  "hub-child-scan-results": { ...get("get_scan_child_device_list", scannedChildren),
    input: z.strictObject({ scan_list: scanCategories }) },
  "hub-child-add": {
    method: "add_child_device_list", write: true,
    input: z.strictObject({ id: deviceId, scan_list: scanCategories }),
    async query(rpc, { id, scan_list }) {
      const scan = z.object({ child_device_list: z.array(scannedChild.passthrough()) }).passthrough()
        .safeParse(await rpc("get_scan_child_device_list", { scan_list }));
      if (!scan.success) throw new ConfigError("The hub returned an invalid scan list.");
      const selected = scan.data.child_device_list.filter((candidate) => candidate.device_id === id);
      if (selected.length !== 1) throw new ConfigError("The hub did not find one matching child in pairing mode.");
      return rpc("add_child_device_list", { ...scan.data, child_device_list: selected });
    },
  },
  "hub-child-remove": set("remove_child_device_list", z.strictObject({ id: deviceId }), ({ id }) =>
    ({ child_device_list: [{ device_id: id }] })),
  "temperature-unit-set": set("set_temperature_unit", z.strictObject({ temp_unit: tempUnit })),
  "temperature-correction": get("get_temperature_correction", z.object({ offset: z.number(),
    use_other_temp_sensor: flag.optional(), using_other_temp_sensor: flag.optional() })),
  "temperature-records": get("get_temperature_records", z.object({ temp_data: temps })),
  "temperature-humidity-records": get("get_temp_humidity_records", z.object({
    local_time: natural, temp_unit: tempUnit, past24h_temp: temps, past24h_humidity: temps,
  })),
  "thermostat-schedule": get("get_sc_schedule_info", z.object({ enable: flag, mode: z.string() })),
  "thermostat-schedule-rules": { ...get("get_sc_schedule_rules", z.object({
    schedule_list: z.array(z.object({ id: z.string(), rule_list: z.array(z.object({
      start_min: clockMinutes, end_min: clockMinutes,
      desired_states: z.object({ target_temp: z.number().optional(), frost_protection_on: flag.optional(),
        temp_unit: tempUnit.optional() }),
    })) })), start_index: natural, sum: natural,
  })), defaults: { start_index: 0 } },
  "strip-light-effect": get("get_lighting_effect", lightEffect),
  "strip-segment-effect": get("get_segment_effect_rule", lightEffect),
  "light-effect-rules": { ...get("get_dynamic_light_effect_rules", z.object({
    rule_list: z.array(colorRule.strip()), start_index: natural.optional(), sum: natural.optional(), enable: flag,
  })), defaults: { start_index: 0 } },
  "light-effect-rule-set": set("edit_dynamic_light_effect_rule", colorRule),
  "light-effect-enable": set("set_dynamic_light_effect_rule_enable",
    z.strictObject({ enable: flag, id: deviceId.optional() }).refine(({ enable, id }) => !enable || id !== undefined)),
  "color-preset-set": set("edit_preset_rules", z.strictObject({ index: int(0, 19), state: lightPreset })),
  "alarm-play": set("play_alarm", z.strictObject({ alarm_duration: duration.optional(),
    alarm_type: tone.optional(), alarm_volume: volume.optional() })),
  "vacuum-locate": set("playSelectAudio", undefined, () => ({ audio_type: "seek_me" })),
  "vacuum-clean-records": get("getCleanRecords", z.object({ record_list: z.array(z.object({
    clean_area: natural, clean_time: natural, record_index: natural,
  })), total_area: natural, total_number: natural, total_time: natural })),
  "vacuum-maps": get("getMapInfo", z.object({ map_num: natural, current_map_id: natural, version: z.string(),
    auto_change_map: flag.optional() })),
  "vacuum-map-rooms": { ...get("getMapData", z.object({
    map_id: natural, area_list: z.array(z.object({ id: natural, name: z.string().optional(), type: z.string() })),
  })), input: z.strictObject({ map_id: natural }), params: ({ map_id }) => ({ map_id, type: 0 }) },
  "vacuum-bin-set": set("setDustCollectionInfo", z.strictObject({
    auto_dust_collection: flag, dust_collection_mode: int(0, 3),
  })),
  "vacuum-water-set": set("setCleanAttr", z.strictObject({ cistern: int(0, 3) }),
    ({ cistern }) => ({ cistern, type: "global" })),
  "vacuum-clean": set("setSwitchClean", undefined, () =>
    ({ clean_mode: 0, clean_on: true, clean_order: true, force_clean: false })),
  "vacuum-supply-reset": set("resetConsumablesTime", z.strictObject({ part: lifeCounter }),
    ({ part }) => ({ reset_list: [part] })),
  "alarm-settings": get("get_alarm_configure", alarm),
  "alarm-settings-set": set("set_alarm_configure", alarm.strict()),
  "alarm-tones": get("get_support_alarm_type_list", z.object({ alarm_type_list: z.array(tone) })),
  "alarm-stop": { method: "stop_alarm", write: true },
  "child-protection": get("get_child_protection", z.object({ enable: flag })),
  "child-protection-set": set("set_child_protection", enabled),
  "frost-protection": get("get_frost_protection", z.object({ min_temp: z.number(), temp_unit: z.string() })),
  "frost-protection-set": set("set_device_info", enabled, ({ enable }) => ({ frost_protection_on: enable })),
  "strip-segments": get("get_device_segment", z.object({ segment: natural })),
  "strip-segments-set": set("set_device_segment", z.strictObject({ segment: int(1, 100) })),
  "device-load": get("get_device_load_info", z.object({ cur_load_num: natural, max_load_num: natural,
    load_level: z.string(), total_memory: natural.optional(), used_memory: natural.optional() })),
  "double-click": get("get_double_click_info", z.object({ enable: flag, action: z.string().optional() })),
  "legacy-meter": oldGet("emeter", "get_realtime", powerReading),
  "legacy-bulb-meter": oldGet("smartlife.iot.common.emeter", "get_realtime", powerReading),
  "legacy-meter-days": oldGet("emeter", "get_daystat", dayStats, dayQuery),
  "legacy-meter-months": oldGet("emeter", "get_monthstat", monthStats, monthQuery),
  "legacy-bulb-meter-days": oldGet("smartlife.iot.common.emeter", "get_daystat", dayStats, dayQuery),
  "legacy-bulb-meter-months": oldGet("smartlife.iot.common.emeter", "get_monthstat", monthStats, monthQuery),
  "legacy-time": oldGet("time", "get_time", legacyTime),
  "legacy-zone": oldGet("time", "get_timezone", legacyZone),
  "legacy-bulb-time": oldGet("smartlife.iot.common.timesetting", "get_time", legacyTime),
  "legacy-bulb-zone": oldGet("smartlife.iot.common.timesetting", "get_timezone", legacyZone),
  "legacy-cloud-link": oldGet("cnCloud", "get_info", cloudLink),
  "legacy-bulb-cloud-link": oldGet("smartlife.iot.common.cloud", "get_info", cloudLink),
  "legacy-bulb-light-state": oldGet("smartlife.iot.smartbulb.lightingservice", "get_light_state", lighting),
  "legacy-strip-light-state": oldGet("smartlife.iot.lightStrip", "get_light_state", lighting),
  "legacy-ambient": oldGet("smartlife.iot.LAS", "get_current_brt", sensorAdc),
  "legacy-ambient-raw": oldGet("smartlife.iot.LAS", "get_adc_value", sensorAdc),
  "legacy-motion-raw": oldGet("smartlife.iot.PIR", "get_adc_value", sensorAdc),
  "legacy-motion-enable": oldSet("smartlife.iot.PIR", "set_enable", enabled, ({ enable }) => ({ enable: Number(enable) })),
  "legacy-ambient-enable": oldSet("smartlife.iot.LAS", "set_enable", enabled, ({ enable }) => ({ enable: Number(enable) })),
  "legacy-fade-on": oldSet("smartlife.iot.dimmer", "set_fade_on_time", range),
  "legacy-fade-off": oldSet("smartlife.iot.dimmer", "set_fade_off_time", range),
  "legacy-gentle-on": oldSet("smartlife.iot.dimmer", "set_gentle_on_time", gentle),
  "legacy-gentle-off": oldSet("smartlife.iot.dimmer", "set_gentle_off_time", gentle),
};
