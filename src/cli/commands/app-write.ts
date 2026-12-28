import { z } from "zod";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";
import { cloud, readAccount } from "./cloud.js";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const temperatureRuleId = z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/);
const unique = z.array(id).max(100).refine((ids) => new Set(ids).size === ids.length);
type Spec = { path: string; method: "POST" | "DELETE" | "PATCH" | "PUT"; input?: z.ZodType; summary: string; deviceServer?: true };
const minutes = z.number().int().min(0).max(1439);
const offset = z.number().int().min(-720).max(720);
const mode = z.enum(["ONCE", "REPEAT"]);
const timeType = z.enum(["NORMAL", "SUNRISE", "SUNSET"]);
const week = z.number().int().min(0).max(127);
const relay = z.strictObject({ on: z.boolean(), brightness: z.number().int().min(1).max(100).optional() });
const timer = z.strictObject({ enable: z.boolean(), delay: z.number().int().min(1).max(86400), desired_states: relay });
const schedule = z.strictObject({
  enable: z.boolean(), mode, week_day: week, s_min: minutes, s_type: timeType, time_offset: offset.optional(),
  desired_states: relay, year: z.number().int().min(2000).max(2100).optional(),
  month: z.number().int().min(1).max(12).optional(), day: z.number().int().min(1).max(31).optional(),
});
const temperature = z.strictObject({
  frost_protection_on: z.boolean().optional(), target_temp: z.number().int().optional(),
  target_temp_float: z.number().int().optional(), temp_unit: z.enum(["celsius", "fahrenheit"]).optional(),
}).refine((value) => Object.keys(value).length > 0);
const smartSchedule = z.strictObject({
  id: temperatureRuleId.optional(), schedule_mode: id,
  rule_list: z.array(z.strictObject({ start_min: minutes, end_min: z.number().int().min(1).max(1440),
    desired_states: temperature }).refine((value) => value.start_min < value.end_min)).max(128),
});
const away = z.strictObject({
  enable: z.boolean(), mode, week_day: week, start_min: minutes, end_min: minutes,
  start_time_type: timeType, end_time_type: timeType,
  start_time_offset: offset.optional(), end_time_offset: offset.optional(),
  frequency: z.number().int().min(0).max(1440).optional(),
});
const specs: Readonly<Record<string, Spec>> = Object.freeze({
  "room-order-set": { path: "/v1/families/{id}/rooms/order", method: "POST",
    input: z.strictObject({ roomIds: unique }), summary: "Change the cloud room order." },
  "room-things-order-set": { path: "/v1/families/{id}/rooms/{room}/thing-order", method: "POST",
    input: z.strictObject({ thingOrders: unique }), summary: "Change the cloud device order for this room." },
  "category-order-set": { path: "/v1/families/{id}/category-order", method: "POST",
    input: z.strictObject({ categories: unique }), summary: "Change the cloud device category order." },
  "common-order-set": { path: "/v1/families/{id}/common-order", method: "POST",
    input: z.strictObject({ commonOrders: unique }), summary: "Change the cloud favorites order." },
  "thing-events-clear": { path: "/v1/things/{id}/events", method: "DELETE", summary: "Delete this device's cloud event history." },
  "thing-notifications-set": { path: "/v1/things/{id}/events/push-settings", method: "POST",
    input: z.strictObject({ msgPushSettings: z.array(z.strictObject({
      eventId: id, enabled: z.boolean(),
    })).min(1).max(25).refine((rows) => new Set(rows.map((row) => row.eventId)).size === rows.length) }),
    summary: "Change cloud event notifications for this device." },
  "thing-avatar-set": { path: "/v1/things/{id}/settings", method: "PATCH",
    input: z.strictObject({ avatarUrl: id }), summary: "Change this device's cloud icon." },
  "thing-favorites-set": { path: "/v1/things/common-device", method: "POST",
    input: z.strictObject({ thingNames: unique.refine((ids) => ids.length > 0), isCommon: z.boolean() }),
    summary: "Change cloud favorites for the listed devices." },
  "thing-timer-add": { path: "/v1/things/{id}/rules/type/timer", method: "POST",
    input: timer, summary: "Add a cloud timer for this device." },
  "thing-timer-edit": { path: "/v1/things/{id}/rules/{rule}/type/timer", method: "PUT",
    input: timer, summary: "Edit this device's cloud timer." },
  "thing-schedule-add": { path: "/v1/things/{id}/rules/type/schedule", method: "POST",
    input: schedule, summary: "Add a cloud schedule for this device." },
  "thing-schedule-edit": { path: "/v1/things/{id}/rules/{rule}/type/schedule", method: "PUT",
    input: schedule, summary: "Edit this device's cloud schedule." },
  "thing-smart-schedule-edit": { path: "/v1/things/{id}/rules/{rule}/type/smartControlSchedule", method: "PUT",
    input: smartSchedule, summary: "Edit this device's cloud temperature schedule.", deviceServer: true },
  "thing-away-add": { path: "/v1/things/{id}/rules/type/awayMode", method: "POST",
    input: away, summary: "Add a cloud away rule for this device." },
  "thing-away-edit": { path: "/v1/things/{id}/rules/{rule}/type/awayMode", method: "PUT",
    input: away, summary: "Edit this device's cloud away rule." },
  "thing-rules-delete": { path: "/v1/things/{id}/rules/batchDelete", method: "POST",
    input: z.strictObject({ removeAll: z.literal(false), ruleIds: unique.refine((ids) => ids.length > 0),
      ruleType: z.enum(["SCHEDULE", "TIMER", "AWAY_MODE", "DYNAMIC_LIGHT_EFFECT"]) }),
    summary: "Delete the named cloud rules from this device." },
  "thing-favorite-set": { path: "/v2/things/{id}/kasa-settings", method: "PATCH",
    input: z.strictObject({ commonDevice: z.boolean() }), summary: "Change whether this Kasa device is a favorite." },
  "thing-unbind": { path: "/v1/things/{id}/unbind", method: "POST",
    summary: "Remove this device from the TP-Link home." },
  "home-save": { path: "/v1/families", method: "PUT",
    input: z.strictObject({ id, name: z.string().trim().min(1).max(64) }), summary: "Save the named TP-Link home." },
  "home-delete": { path: "/v1/families/{id}", method: "DELETE", summary: "Delete this TP-Link home." },
  "automation-touch": { path: "/v1/smarts/{id}/touch", method: "POST", summary: "Record an automation as recently used." },
  "automation-logs-clear": { path: "/v1/smarts/logs", method: "DELETE", summary: "Delete all cloud automation logs." },
});
type Options = GuardOptions & BodyOptions & { room?: string; rule?: string; account?: string; baseUrl?: string };
export async function appWrite(operation: string, target: string | undefined, opts: Options): Promise<void> {
  const r = reporter(opts);
  if (operation === "list") {
    if (target || opts.room || opts.rule || opts.data !== undefined || opts.dataFile !== undefined) {
      throw new UsageError("List does not take a target or data.");
    }
    const names = Object.keys(specs);
    r.result(names, names.join("\n"));
    return;
  }
  assertWritable(opts);
  const spec = Object.hasOwn(specs, operation) ? specs[operation] : undefined;
  if (!spec) throw new UsageError("Unknown app write. Run `kasa app-write list`.");
  if (spec.path.includes("{id}") ? !id.safeParse(target).success : target !== undefined) {
    throw new UsageError(spec.path.includes("{id}") ? "Enter the cloud home or automation ID." : "This operation does not take an ID.");
  }
  if (spec.path.includes("{room}") ? !id.safeParse(opts.room).success : opts.room !== undefined) {
    throw new UsageError(spec.path.includes("{room}") ? "Enter the room ID with --room." : "This operation does not take a room.");
  }
  const ruleId = spec.deviceServer ? temperatureRuleId : id;
  if (spec.path.includes("{rule}") ? !ruleId.safeParse(opts.rule).success : opts.rule !== undefined) {
    throw new UsageError(spec.path.includes("{rule}") ? "Enter the rule ID with --rule." : "This operation does not take a rule.");
  }
  const data = await readJsonBody(opts);
  const body = spec.input?.safeParse(data);
  if ((!spec.input && data !== undefined) || body?.success === false) throw new UsageError("Invalid fields for this app write.");
  const temperatureSchedule = spec.deviceServer ? smartSchedule.parse(body?.data) : undefined;
  if (temperatureSchedule?.id !== undefined && temperatureSchedule.id !== opts.rule) {
    throw new UsageError("The temperature schedule ID in the file must match the rule ID.");
  }
  const summary = [spec.summary, target, opts.room, opts.rule].filter(Boolean).join(" ");
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  const answer = await confirmDestructive(summary, opts);
  if (!answer.confirmed) {
    const result = abortOutcome(answer.reason, "Cloud change cancelled.");
    r.result(result, result.hint ?? result.summary);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  const cfg = resolveConfig(opts);
  const vendor = cloud(cfg, r);
  const session = await vendor.login(readAccount(cfg));
  const app = spec.deviceServer ? await vendor.thingService(session, target!) : await vendor.appService(session);
  const path = spec.path.replace("{id}", target ?? "").replace("{room}", opts.room ?? "")
    .replace("{rule}", opts.rule === undefined ? "" : encodeURIComponent(opts.rule));
  const reply = await app.request(path, { method: spec.method,
    body: temperatureSchedule ? { ...temperatureSchedule, id: opts.rule } : body?.data });
  const codes = z.object({ error_code: z.number().optional(), errorCode: z.number().optional(), conflict_id: z.string().nullish() })
    .nullable().safeParse(reply.data);
  if (!codes.success) throw new ConfigError("TP-Link returned an unexpected reply. Check the current state before retrying.");
  if (codes.data?.error_code || codes.data?.errorCode) throw new ConfigError("TP-Link refused the change.");
  if (codes.data?.conflict_id) throw new ConfigError("TP-Link found a conflict with an existing schedule.");
  printDryRun(dryRunSummary(true, "TP-Link accepted the request."), false, r);
}
