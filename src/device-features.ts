import { z } from "zod";
import type { LegacyRpc } from "./client-lan.js";
import { extraFeatures } from "./extra-features.js";
import { modelFeatures } from "./model-features.js";

type Params = Record<string, unknown>;
export type FeatureRpc = (method: string, params?: unknown, legacy?: LegacyRpc) => Promise<unknown>;
export type Feature = {
  method: string;
  input?: z.ZodType<Params>;
  output?: z.ZodType;
  params?: (body: Params) => Params;
  legacy?: (body: Params) => LegacyRpc | undefined;
  defaults?: Params;
  write?: boolean;
  legacyOnly?: boolean;
  localAccount?: true;
  query?: (rpc: FeatureRpc, body: Params) => Promise<unknown>;
};
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const boolean = z.boolean();
const minutes = integer(0, 1439);
const days = integer(0, 127);
const percent = integer(1, 100);
const nonempty = z.string().trim().min(1);
const ruleId = z.strictObject({ id: nonempty });
const timerMode = z.string().toUpperCase().pipe(z.enum(["ONCE", "REPEAT"])).transform((value) => value.toLowerCase());
const timeType = z.string().toUpperCase().pipe(z.enum(["NONE", "NORMAL", "SUNRISE", "SUNSET"]))
  .transform((value) => value.toLowerCase());
const date = { day: integer(0, 31), month: integer(0, 12), year: integer(0, 2100) };
const desired = z.strictObject({ on: boolean, brightness: percent.optional() });
const rule = z.strictObject({
  ...date, enable: boolean, mode: timerMode, week_day: days, desired_states: desired,
  s_type: timeType, s_min: minutes, time_offset: integer(-720, 720),
  e_type: timeType, e_min: minutes, e_action: z.literal("none"),
}).partial({ day: true, month: true, year: true, time_offset: true, e_type: true, e_min: true, e_action: true });
const countdown = z.strictObject({
  enable: boolean, delay: integer(1, 86400), desired_states: desired,
});
const away = z.strictObject({
  ...date, enable: boolean, mode: timerMode, week_day: days,
  start_min: minutes, end_min: minutes, start_time_type: timeType, end_time_type: timeType,
  start_time_offset: integer(-720, 720), end_time_offset: integer(-720, 720), frequency: integer(0, 1440),
}).partial({ day: true, month: true, year: true, start_time_offset: true, end_time_offset: true, frequency: true });

const legacy = (module: string, method: string) => (params: Params): LegacyRpc => ({ module, method, params });
const read = (method: string, output: z.ZodType, defaults?: Params, old?: Feature["legacy"]): Feature =>
  ({ method, output, defaults, legacy: old });
const write = (method: string, input?: Feature["input"], params?: Feature["params"], old?: Feature["legacy"]): Feature =>
  ({ method, input, params, legacy: old, write: true });
const zNumber = z.number();
const safetyObject = z.object({
  enabled: boolean.optional(), enable: boolean.optional(), protection_power: zNumber.optional(),
  max_power: zNumber.optional(),
}).refine((value) => Object.keys(value).length > 0);
const chargeGuard = z.strictObject({
  charging_enabled: boolean,
  charging_power: integer(1, 100),
  charging_time: integer(60, 17940),
  type: integer(0, 3).nullable().optional(),
});
const ruleList = z.object({
  enable: boolean.optional(), sum: zNumber.optional(), start_index: zNumber.optional(),
  rule_list: z.array(z.object({ id: nonempty }).passthrough()),
});
const removeRule = (method: string) => write(method, ruleId, ({ id }) => ({
  remove_all: false, rule_list: [{ id }],
}));
const rulePage = { start_index: 0 };
const defaultStates = z.object({
  type: nonempty, re_power_type: nonempty.optional(),
  state: z.object({ on: boolean.optional(), brightness: percent.optional() }).optional(),
});
const transition = z.strictObject({ duration: integer(1, 60), enable: boolean });
const transitionStatus = z.object({ duration: zNumber.nonnegative(), enable: boolean,
  max_duration: zNumber.optional() });
const energyHistoryInput = z.strictObject({
  start_timestamp: z.number().int().nonnegative(), end_timestamp: z.number().int().nonnegative(),
  interval: integer(1, 43200),
}).refine(({ start_timestamp, end_timestamp }) => end_timestamp > start_timestamp);
const history = z.object({
  start_timestamp: zNumber, end_timestamp: zNumber, interval: zNumber, data: z.array(zNumber),
});
const powerRates = z.strictObject({
  midpeak: zNumber.nonnegative(), offpeak: zNumber.nonnegative(), onpeak: zNumber.nonnegative(),
  period: z.array(integer(0, 365)).length(4),
  weekday_config: z.array(integer(0, 3)).length(24), weekend_config: z.array(integer(0, 3)).length(24),
});
const rates = z.strictObject({
  type: z.enum(["constant", "time_of_use"]), constant_price: zNumber.nonnegative(),
  time_of_use_config: z.strictObject({ summer: powerRates, winter: powerRates }).optional(),
}).refine(({ type, time_of_use_config }) => type !== "time_of_use" || !!time_of_use_config);
const toggle = z.union([z.literal(0), z.literal(1)]);
const legacyTimer = z.strictObject({ name: nonempty, enable: toggle, act: toggle, delay: integer(1, 86400) });
const legacyTimes = z.strictObject({
  name: nonempty, enable: toggle, repeat: toggle, wday: z.array(toggle).length(7),
  smin: minutes, emin: minutes, stime_opt: integer(-1, 3), etime_opt: integer(-1, 3),
  year: date.year.optional(), month: date.month.optional(), day: date.day.optional(),
});
const legacySchedule = legacyTimes.extend({ sact: integer(-1, 1), eact: integer(-1, 1).optional(),
  soffset: integer(-720, 720).optional(), eoffset: integer(-720, 720).optional() });
const legacyAway = legacyTimes.extend({ frequency: integer(1, 1440).optional() });
const legacyRuleList = z.object({ enable: toggle.optional(),
  rule_list: z.array(z.object({ id: nonempty }).passthrough()) });

function legacyRuleGroup(name: string, module: string,
  body: typeof legacyTimer | typeof legacySchedule | typeof legacyAway): Record<string, Feature> {
  return {
    [`legacy-${name}-list`]: { ...read("get_rules", legacyRuleList, undefined, legacy(module, "get_rules")), legacyOnly: true },
    [`legacy-${name}-add`]: { ...write("add_rule", body, undefined, legacy(module, "add_rule")), legacyOnly: true },
    [`legacy-${name}-edit`]: { ...write("edit_rule", body.extend({ id: nonempty }), undefined,
      legacy(module, "edit_rule")), legacyOnly: true },
    [`legacy-${name}-delete`]: { ...write("delete_rule", ruleId, undefined, legacy(module, "delete_rule")), legacyOnly: true },
  };
}
const wifiList = z.object({ ap_list: z.array(z.object({
  ssid: z.string(), key_type: nonempty, channel: zNumber.optional(), signal_level: zNumber.optional(),
})) }).transform(({ ap_list }) => ({ networks: ap_list.map((ap) => ({
  ...ap, ssid: Buffer.from(ap.ssid, "base64").toString("utf8"),
})) }));

export const deviceFeatures: Readonly<Record<string, Feature>> = Object.freeze({
  ...legacyRuleGroup("schedule", "schedule", legacySchedule),
  ...legacyRuleGroup("countdown", "count_down", legacyTimer),
  ...legacyRuleGroup("away", "anti_theft", legacyAway),
  "output": read("get_device_info", z.union([
    z.object({ device_on: boolean }),
    z.object({ relay_state: z.union([z.literal(0), z.literal(1)]) })
      .transform(({ relay_state }) => ({ device_on: relay_state === 1 })),
    z.object({ light_state: z.object({ on_off: z.union([z.literal(0), z.literal(1)]) }) })
      .transform(({ light_state }) => ({ device_on: light_state.on_off === 1 })),
  ]), undefined, legacy("system", "get_sysinfo")),
  "output-set": write("set_device_info", z.strictObject({ on: boolean }),
    ({ on }) => ({ device_on: on }),
    ({ on }) => ({ module: "system", method: "set_relay_state", params: { state: on ? 1 : 0 } })),
  "capabilities": read("component_nego", z.object({ component_list: z.array(z.object({ id: nonempty, ver_code: zNumber })) })),
  "wifi-scan": read("get_wireless_scan_info", wifiList, rulePage),
  "cloud-link": read("get_connect_cloud_state", z.object({ status: zNumber })),
  "time": read("get_device_time", z.object({ timestamp: zNumber, time_diff: zNumber, region: nonempty.optional() })),
  "time-set": write("set_device_time", z.strictObject({
    timestamp: z.number().int().positive(), time_diff: integer(-840, 840), region: nonempty,
  })),
  "schedule-list": read("get_schedule_rules", ruleList, rulePage),
  "schedule-add": write("add_schedule_rule", rule),
  "schedule-edit": write("edit_schedule_rule", rule.extend({ id: nonempty })),
  "schedule-delete": removeRule("remove_schedule_rules"),
  "countdown-list": read("get_countdown_rules", ruleList, rulePage),
  "countdown-add": write("add_countdown_rule", countdown),
  "countdown-edit": write("edit_countdown_rule", countdown.extend({ id: nonempty })),
  "countdown-delete": removeRule("remove_countdown_rules"),
  "away-list": read("get_antitheft_rules", ruleList, rulePage),
  "away-add": write("add_antitheft_rule", away),
  "away-edit": write("edit_antitheft_rule", away.extend({ id: nonempty })),
  "away-delete": removeRule("remove_antitheft_rules"),
  "auto-off": read("get_auto_off_config", z.object({ enable: boolean, delay_min: zNumber }), rulePage),
  "auto-off-set": write("set_auto_off_config", z.strictObject({ enable: boolean, delay_min: integer(0, 1440) })),
  "next-event": read("get_next_event", z.object({
    id: z.string().optional(), type: zNumber.optional(), start_time: zNumber.optional(), end_time: zNumber.optional(),
  })),
  "brightness": read("get_device_info", z.object({ brightness: percent })),
  "brightness-set": write("set_device_info", z.strictObject({ brightness: percent }),
    undefined, legacy("smartlife.iot.dimmer", "set_brightness")),
  "presets": read("get_preset_rules", z.object({ brightness: z.array(percent) })),
  "presets-set": write("set_preset_rules", z.strictObject({ brightness: z.array(percent).min(1).max(10) })),
  "fade": read("get_on_off_gradually_info", z.object({
    enable: boolean.optional(), on_state: transitionStatus.optional(), off_state: transitionStatus.optional(),
  }).refine((f) => f.enable !== undefined || !!f.on_state || !!f.off_state)),
  "fade-set": write("set_on_off_gradually_info", z.union([
    z.strictObject({ enable: boolean }),
    z.strictObject({ on_state: transition }),
    z.strictObject({ off_state: transition }),
  ])),
  "dimmer-calibrate": write("set_calibrate_brightness", z.strictObject({
    min_threshold: percent, max_threshold: percent,
  }).refine(({ min_threshold, max_threshold }) => min_threshold <= max_threshold)),
  "dimmer-calibration": read("get_calibrate_brightness", z.object({ min_threshold: percent, max_threshold: percent })),
  "dimmer-calibration-test": write("test_dimmer_calibration", z.strictObject({
    delay: integer(0, 30), duration: integer(1, 60),
  })),
  "firmware": read("get_latest_fw", z.object({
    fw_ver: z.string(), need_to_upgrade: boolean, release_date: z.string().optional(),
    release_note: z.string().optional(), fw_size: zNumber.optional(), file_size: zNumber.optional(),
  })),
  "firmware-progress": read("get_fw_download_state", z.object({
    status: zNumber, download_progress: zNumber, upgrade_time: zNumber.optional(), reboot_time: zNumber.optional(),
  })),
  "firmware-update": write("fw_download"),
  "firmware-auto": read("get_auto_update_info", z.object({ enable: boolean, time: zNumber, random_range: zNumber })),
  "firmware-auto-set": write("set_auto_update_info", z.strictObject({
    enable: boolean, time: minutes, random_range: integer(0, 1440),
  })),
  "reboot": write("device_reboot", z.strictObject({ delay: integer(1, 60) }), undefined, legacy("system", "reboot")),
  "factory-reset": write("device_reset", undefined, undefined, () => ({ module: "system", method: "reset", params: { delay: 1 } })),
  "rename-local": write("set_device_info", z.strictObject({ name: nonempty.max(64) }),
    ({ name }) => ({ nickname: Buffer.from(String(name), "utf8").toString("base64") }),
    ({ name }) => ({ module: "system", method: "set_dev_alias", params: { alias: name } })),
  "energy": read("get_energy_usage", z.object({
    current_power: zNumber, today_energy: zNumber, month_energy: zNumber,
    today_energy_mwh: zNumber.optional(), month_energy_mwh: zNumber.optional(),
    today_runtime: zNumber.optional(), month_runtime: zNumber.optional(),
  })),
  "watts": read("get_current_power", z.object({ current_power: zNumber })),
  "meter": read("get_emeter_data", z.object({ power_mw: zNumber, current_ma: zNumber, voltage_mv: zNumber })),
  "energy-history": { method: "get_energy_data", input: energyHistoryInput, output: history },
  "power-history": { method: "get_power_data", input: energyHistoryInput, output: history },
  "energy-rates": read("get_electricity_price_config", rates),
  "energy-rates-set": write("set_electricity_price_config", rates),
  "usage": read("get_device_usage", z.object({
    power_usage: z.record(z.string(), zNumber).optional(), time_usage: z.record(z.string(), zNumber),
    saved_power: z.record(z.string(), zNumber).optional(),
  })),
  "led": read("get_led_info", z.object({
    led_rule: nonempty, led_status: boolean.optional(), night_mode: z.object({
      start_time: zNumber.optional(), end_time: zNumber.optional(), night_mode_type: z.string().optional(),
      sunrise_offset: zNumber.optional(), sunset_offset: zNumber.optional(),
    }).optional(),
  })),
  "led-set": write("set_led_info", z.strictObject({
    led_rule: z.enum(["always", "never", "night_mode"]),
    night_mode: z.strictObject({ start_time: minutes, end_time: minutes,
      night_mode_type: z.enum(["sunrise_sunset", "custom"]), sunrise_offset: integer(-120, 120).optional(),
      sunset_offset: integer(-120, 120).optional() }).optional(),
  }).refine((config) => config.led_rule !== "night_mode" || !!config.night_mode),
    undefined, ({ led_rule }) => {
      if (led_rule === "night_mode") return undefined;
      return { module: "system", method: "set_led_off", params: { off: led_rule === "never" ? 1 : 0 } };
    }),
  "power-on": read("get_device_info", z.object({ default_states: defaultStates })),
  "power-on-set": write("set_device_info", z.strictObject({ default_states: z.union([
    z.strictObject({ type: z.literal("last_states"),
      re_power_type: z.enum(["last_states", "always_on", "always_off"]).optional() }),
    z.strictObject({ type: z.literal("custom"),
      state: z.strictObject({ on: boolean, brightness: percent.optional() }) }),
  ]) })),
  "overheat": read("get_device_info", z.object({ overheat_status: nonempty })),
  "power-protection": read("get_protection_power", safetyObject),
  "power-protection-set": write("set_protection_power", z.strictObject({
    enabled: boolean, protection_power: integer(0, 4000),
  })),
  "max-power": read("get_max_power", z.object({ max_power: zNumber })),
  "charge-guard": read("get_charging_protect", chargeGuard.strip()),
  "charge-guard-set": write("set_charging_protect", chargeGuard, ({ type, ...params }) =>
    type == null ? params : { ...params, type }),
  "load-protection-state": read("get_device_info", z.object({
    charging_status: z.union([z.string(), z.number(), z.boolean()]).optional(),
    overcurrent_status: z.union([z.string(), z.number(), z.boolean()]).optional(),
  }).refine((result) => result.charging_status !== undefined || result.overcurrent_status !== undefined)),
  ...modelFeatures,
  ...extraFeatures,
  "homekit-availability": read("get_homekit_info", z.object({
    mfi_setup_code: z.string().min(1),
  }).transform(() => ({ pairingAvailable: true }))),
  "matter-status": read("get_commissioned_status", z.object({
    status: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    expired_time: z.number().int().nonnegative(),
    bind_fabrics: z.array(z.object({ fabric_index: z.number().int().positive(),
      label: z.string().optional(), vendor_id: z.number().int().nonnegative().optional() })).nullish(),
  })),
  "matter-availability": read("get_matter_setup_info", z.object({
    setup_code: z.string().min(1), setup_payload: z.string().min(1),
  }).transform(() => ({ pairingAvailable: true }))),
});

export function getDeviceFeature(name: string): Feature | undefined {
  return Object.hasOwn(deviceFeatures, name) ? deviceFeatures[name] : undefined;
}
