import { z } from "zod";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";
import { cloud, readAccount } from "./cloud.js";

const key = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const count = z.number().int().nonnegative();
const listPage = { page: count.default(0), pageSize: z.number().int().min(1).max(100).default(20) };
const page = (row: z.ZodType) => z.object({ page: count, total: count, data: z.array(row) });
type Spec = {
  path: string;
  output: z.ZodType;
  input?: z.ZodType<Record<string, string | number | boolean | undefined>>;
  pretty?: (data: unknown) => string;
  deviceServer?: true;
};
const order = (field: string) => z.object({ [field]: z.array(z.string()), recordTimestamp: count.nullish() });
const usage = z.object({ today: count, past7: count.optional(), past30: count.optional() });
const eventIds = z.string().regex(/^[A-Za-z0-9_,-]{1,512}$/);
const components = z.object({ componentList: z.array(z.object({ id: z.string(), ver_code: count })) });
const nextEvent = z.object({ type: z.number().int(), startTime: count.optional(), endTime: count.optional(),
  id: z.string().nullish() });
const homeEvent = z.object({ thingName: key, nextEvent: nextEvent.nullish(), roomName: z.string().nullish() });
const ruleOutput = z.object({ ruleList: z.array(z.object({ id: key, enable: z.boolean().optional(),
  name: z.string().nullish(), s_min: count.optional(), s_type: z.string().optional(),
  desired_states: z.object({ on: z.boolean().optional() }).optional(),
})), startIndex: count.optional(), sum: count.optional() });
const temperatureSchedules = z.object({
  ruleList: z.array(z.object({
    schedule_mode: key.nullish(), start_index: count.nullish(), sum: count.nullish(),
    schedule_list: z.array(z.object({
      id: z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/),
      rule_list: z.array(z.object({
        start_min: count.max(1439).nullish(), end_min: count.max(1440).nullish(),
        desired_states: z.object({
          target_temp: z.number().int().nullish(), target_temp_float: z.number().int().nullish(),
          temp_unit: z.enum(["celsius", "fahrenheit"]).nullish(), frost_protection_on: z.boolean().nullish(),
        }).nullish(),
      })).nullish(),
    })).nullish(),
  })),
});
const snakeCaseRules = z.object({ rule_list: z.array(z.unknown()), start_index: count.optional(), sum: count.optional() });
const withRuleAliases = (schema: z.ZodType) => z.preprocess((value) => {
  if (value && typeof value === "object" && Object.hasOwn(value, "ruleList")) return value;
  const snake = snakeCaseRules.safeParse(value);
  return snake.success ? { ruleList: snake.data.rule_list, startIndex: snake.data.start_index, sum: snake.data.sum } : value;
}, schema);
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
function prettySchedules(value: unknown) {
  const result = value as z.infer<typeof ruleOutput>;
  if (!result.ruleList.length) return "No schedules found.";
  return result.ruleList.map((row) => [row.name?.replace(/[\p{C}]/gu, " "), `(${row.id})`,
    row.enable === undefined ? undefined : row.enable ? "enabled" : "disabled",
    row.s_type && row.s_type !== "NORMAL" ? row.s_type.toLowerCase() : row.s_min === undefined ? undefined : clock(row.s_min),
    row.desired_states?.on === undefined ? undefined : row.desired_states.on ? "turn on" : "turn off",
  ].filter(Boolean).join("  ")).join("\n");
}
function prettyTemperatureSchedules(value: unknown) {
  const { ruleList } = value as z.infer<typeof temperatureSchedules>;
  return ruleList.flatMap((group) => (group.schedule_list ?? []).map((schedule) => [
    [schedule.id, group.schedule_mode].filter(Boolean).join("  "),
    ...(schedule.rule_list ?? []).map(({ start_min, end_min, desired_states }) => {
      const time = start_min != null && end_min != null ? `${clock(start_min)} to ${clock(end_min)}` : undefined;
      const temperature = desired_states?.target_temp_float != null ? desired_states.target_temp_float / 10
        : desired_states?.target_temp;
      const setting = desired_states?.frost_protection_on ? "frost protection"
        : temperature != null && desired_states?.temp_unit ? `${temperature} °${desired_states.temp_unit === "celsius" ? "C" : "F"}`
        : temperature != null ? String(temperature) : undefined;
      return `  ${[time, setting].filter(Boolean).join("  ")}`;
    }),
  ].join("\n"))).join("\n") || "No temperature schedules found.";
}
const pagination = z.strictObject({ startIndex: count.default(0) });
function ruleRead(type: string): Spec {
  return { path: `/v1/things/{id}/rules?ruleType=${type}`, input: pagination, output: ruleOutput };
}
const specs: Readonly<Record<string, Spec>> = Object.freeze({
  "thing-components": { path: "/v1/things/{id}/components", output: components },
  "thing-details": { path: "/v1/things/{id}/details", output: z.object({
    model: z.string(), fwVer: z.string().nullish(), hwVer: z.string().nullish(),
    mac: z.string().nullish(), ip: z.string().nullish(), ssid: z.string().nullish(), deviceType: z.string().nullish(),
  }) },
  "thing-signal": { path: "/v1/things/{id}/rt-info", output: z.object({
    signalLevel: count, rssi: z.number().int().nullish(),
    curLoadNum: count.nullish(), maxLoadNum: count.nullish(),
    loadLevel: z.string().nullish(), totalMemory: count.nullish(), usedMemory: count.nullish(),
  }) },
  "thing-next-event": { path: "/v1/things/{id}/next-events", output: z.object({
    type: z.number().int(), startTime: count.optional(), endTime: count.optional(), id: z.string().nullish(),
  }) },
  "thing-usage": { path: "/v1/things/{id}/usage", output: z.object({
    timeUsage: usage.nullish(), powerUsage: usage.nullish(), savedUsage: usage.nullish(),
    energyUsage: z.object({ current_power: count, today_energy: count, month_energy: count,
      today_runtime: count.optional(), month_runtime: count.optional() }).nullish(),
  }).refine((value) => Object.values(value).some((entry) => entry != null)) },
  "thing-settings": { path: "/v1/things/{id}/settings", output: z.object({
    region: z.string().nullish(), timeDiff: z.number().int().nullish(),
    commonDevice: z.boolean().nullish(), avatarUrl: z.string().nullish(), lang: z.string().nullish(),
  }).refine((value) => Object.keys(value).length > 0) },
  "thing-events": { path: "/v1/things/{id}/events", input: z.strictObject({
    afterTime: count.optional(), beforeTime: count.optional(),
    fetchSize: z.number().int().min(1).max(100).default(20), filteredEventIds: eventIds.optional(),
  }).refine(({ afterTime, beforeTime }) => afterTime === undefined || beforeTime === undefined || beforeTime >= afterTime),
    output: z.object({ events: z.array(z.object({ eventId: z.string(), logId: count.nullish(),
      name: z.string().nullish(), timestamp: count })) }) },
  "thing-notifications": { path: "/v1/things/{id}/events/push-settings", input: z.strictObject({ eventIds }),
    output: z.object({ msgPushSettings: z.array(z.object({ eventId: key, enabled: z.boolean() })) }) },
  "thing-owner": { path: "/v1/things/{id}/owner", input: z.strictObject({ isSubThing: z.boolean().default(false) }),
    output: z.object({ cloudUserName: z.string(), bindingTime: count.optional(), nickname: z.string().nullish() }) },
  "thing-users": { path: "/v1/things/{id}/users", input: z.strictObject({ isSubThing: z.boolean().default(false) }),
    output: z.object({ margin: count, userList: z.array(z.object({
      cloudUserName: z.string(), role: z.number().int(), nickname: z.string().nullish(),
    })) }) },
  "thing-controlled": { path: "/v2/things/{id}/controlled-things-status", output: z.object({ thingNameList: z.array(key) }) },
  "thing-supported": { path: "/v1/things/{id}/support-info", input: z.strictObject({ typeList: eventIds }),
    output: z.object({
      components: components.nullish(),
      support_alarms: z.object({ alarm_type_list: z.array(z.string()) }).nullish(),
      support_categories: z.object({ device_category_list: z.array(z.object({ category: z.string() })) }).nullish(),
    }).refine((data) => Object.values(data).some((entry) => entry != null)) },
  "thing-switch-info": { path: "/v2/things/{id}/switch-info", output: z.object({
    topos: z.object({ position: count, slotNumber: count, subThingName: z.string() }),
  }) },
  "thing-child-scan": { path: "/v1/things/{id}/onboarding/sub-things", output: z.object({
    scan_status: z.string(), child_device_list: z.array(z.object({
      device_id: z.string(), device_model: z.string().optional(), category: z.string().optional(),
    })).nullish(),
  }) },
  "thing-smart-schedules": { path: "/v1/things/{id}/rules?ruleType=smartControlSchedule",
    input: z.strictObject({ startIndex: count.default(0), subType: key }), output: withRuleAliases(temperatureSchedules),
    pretty: prettyTemperatureSchedules, deviceServer: true },
  "comfort-level": { path: "/v1/things/comfortLevel", input: z.strictObject({
    dryBulbAirTemperature: z.number(), meanRadiantTemperature: z.number(),
    relativeAirSpeed: z.number().nonnegative(), relativeHumidity: z.number().int().min(0).max(100),
    metabolicRate: z.number().positive(), clothingInsulation: z.number().nonnegative(),
  }), output: z.object({ humidityComfort: z.number().int(), pmv: z.number(), thermalComfort: z.number().int() }) },
  "home-next-events": { path: "/v2/next-events", input: z.strictObject({ familyId: key }), output: z.array(homeEvent) },
  "home-next-event": { path: "/v2/next-events/latest", input: z.strictObject({ familyId: key }), output: homeEvent },
  "thing-schedules": { ...ruleRead("schedule"), output: withRuleAliases(ruleOutput), pretty: prettySchedules },
  "thing-away-rules": ruleRead("awayMode"),
  "thing-timers": ruleRead("timer"),
  "thing-light-effect-rules": ruleRead("dynamicLightEffect"),
  "thing-guard-rules": ruleRead("guardMode"),
  "thing-music-rules": ruleRead("musicRhythmMode"),
  "room-list": { path: "/v1/families/{id}/rooms", input: z.strictObject(listPage),
    output: page(z.object({ id: key, name: z.string() })) },
  "room-order": { path: "/v1/families/{id}/thing-order",
    input: z.strictObject({ ...listPage, roomIds: z.string().regex(/^[A-Za-z0-9_,-]{1,512}$/).optional() }),
    output: page(z.object({ roomId: key, thingOrders: z.array(z.string()), favorite: z.boolean().optional() })) },
  "category-order": { path: "/v1/families/{id}/category-order", output: order("categories") },
  "common-order": { path: "/v1/families/{id}/common-order", output: order("commonOrders") },
  "automation-logs": { path: "/v1/smarts/logs", input: z.strictObject({
    ...listPage, afterTime: count.optional(), beforeTime: count.optional(),
  }).refine(({ afterTime, beforeTime }) => afterTime === undefined || beforeTime === undefined || afterTime <= beforeTime),
    output: page(z.object({ id: key, smartId: z.string(), smartName: z.string().nullish(), code: z.number().int(),
      timestamp: z.string(), triggerCount: count.optional() })) },
  "automation-templates": { path: "/v1/smarts/templates", input: z.strictObject({
    ...listPage, lang: z.string().regex(/^[A-Za-z-]{2,16}$/).default("en"), dynamicAdaptive: z.boolean().default(false),
  }), output: page(z.object({ name: z.string(), title: z.string().nullish(), subTitle: z.string().nullish() })) },
});

type Options = BodyOptions & { account?: string; baseUrl?: string; json?: boolean };
export async function appRead(operation: string, target: string | undefined, opts: Options): Promise<void> {
  const r = reporter(opts);
  if (operation === "list") {
    if (target || opts.data !== undefined || opts.dataFile !== undefined) throw new UsageError("List does not take a target or data.");
    const list = Object.keys(specs);
    r.result(list, list.join("\n"));
    return;
  }
  const spec = Object.hasOwn(specs, operation) ? specs[operation] : undefined;
  if (!spec) throw new UsageError("Unknown app read. Run `kasa app-read list`.");
  const expectsId = spec.path.includes("{id}");
  if (expectsId ? !key.safeParse(target).success : target !== undefined) {
    throw new UsageError(expectsId ? "Enter the cloud device or home ID." : "This app read does not take an ID.");
  }
  const body = await readJsonBody(opts);
  const params = spec.input?.safeParse(body ?? {});
  if ((!spec.input && body !== undefined) || params?.success === false) throw new UsageError("Invalid query fields for this app read.");
  const cfg = resolveConfig(opts);
  const vendor = cloud(cfg, r);
  const session = await vendor.login(readAccount(cfg));
  const app = spec.deviceServer ? await vendor.thingService(session, target!) : await vendor.appService(session);
  const path = target === undefined ? spec.path : spec.path.replace("{id}", target);
  const reply = await app.request(path, { params: params?.data });
  const result = spec.output.safeParse(reply.data);
  if (!result.success) throw new ConfigError(`TP-Link returned an unexpected ${operation} reply.`);
  r.result(result.data, spec.pretty?.(result.data) ?? JSON.stringify(result.data, null, 2));
}
