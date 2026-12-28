import { randomBytes } from "node:crypto";
import { z } from "zod";
import { GroupsClient } from "../../client-groups.js";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";
import { cloud, readAccount } from "./cloud.js";
import { deviceNamesMatch } from "./features.js";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const name = z.string().trim().min(1).max(64).refine((value) => !/[\p{C}]/u.test(value));
const schedule = z.union([
  z.strictObject({ mode: z.literal(0), daysOfWeek: z.number().int().min(1).max(127),
    time: z.number().int().min(0).max(1439) }),
  z.strictObject({ mode: z.union([z.literal(1), z.literal(2)]), daysOfWeek: z.number().int().min(1).max(127),
    offsetMins: z.number().int().min(-720).max(720) }),
]);
const delay = z.number().int().min(0).max(86400).default(0);
const desired = {
  on: z.boolean(), brightness: z.number().int().min(1).max(100).optional(), delaySeconds: delay,
};
const stateValue = z.string().min(1).max(128);
const stateCondition = z.strictObject({
  key: id,
  dataType: z.enum(["INT", "LONG", "FLOAT", "DOUBLE", "STRING", "BOOL"]),
  op: z.enum(["EQ", "NE", "CONTAINS", "START_WITH", "ENDS_WITH", "REGEX", "BETWEEN", "NOT_BETWEEN",
    "IN", "NOT_IN", "GT", "GE", "LT", "LE"]),
  value: z.union([
    z.strictObject({ data: stateValue }),
    z.strictObject({ min: stateValue, max: stateValue }),
    z.strictObject({ list: z.array(stateValue).min(1).max(20) }),
  ]),
}).refine(({ op, value }) => {
  if (op === "BETWEEN" || op === "NOT_BETWEEN") return "min" in value;
  if (op === "IN" || op === "NOT_IN") return "list" in value;
  return "data" in value;
});
const trigger = z.union([
  z.strictObject({ device: name, event: z.strictObject({
    name: id, paramList: z.array(stateCondition).max(10).optional(),
  }) }),
  z.strictObject({ device: name, stateReported: z.strictObject({
    stateList: z.array(stateCondition).min(1).max(10),
  }) }),
]);
const minute = z.number().int().min(0).max(1439);
const periodMode = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const period = z.strictObject({
  periodType: z.literal("CUSTOM"), daysOfWeek: z.number().int().min(1).max(127),
  startType: periodMode, endType: periodMode,
  customTime: z.strictObject({ startTime: minute, endTime: minute }),
}).refine(({ startType, endType, customTime }) =>
  startType !== endType || customTime.startTime !== customTime.endTime);
const scene = z.strictObject({
  id: id.optional(), name, enabled: z.boolean(), schedules: z.array(schedule).min(1).max(10).optional(),
  triggers: z.array(trigger).min(1).max(10).optional(),
  condition: z.union([z.literal(0), z.literal(1)]).optional(),
  period: period.optional(),
  actions: z.array(z.union([
    z.strictObject({ device: name, ...desired }),
    z.strictObject({ group: name, ...desired }),
    z.strictObject({ scene: id, delaySeconds: delay }),
  ])).min(1).max(25),
}).refine(({ condition, period, schedules, triggers }) =>
  (condition === undefined && period === undefined) || schedules !== undefined || triggers !== undefined);
const target = z.object({ thingName: z.string() });
const property = z.object({ id, dataType: z.string(), accessMode: z.string().nullish() });
const thingModel = z.object({
  events: z.array(z.object({ id, uploadParams: z.array(property).nullish() })),
  properties: z.array(property),
});
const desiredState = z.object({ on: z.boolean().optional(), brightness: z.number().int().optional() });
const savedAction = z.object({ delaySeconds: z.number().int().nullish(), stateDesired: desiredState.nullish() });
const referenceTarget = z.object({ id });
const smartRow = z.object({ id, name, avatarUrl: z.string().nullish(), enabled: z.boolean(),
  effectivePeriod: z.object({ periodType: z.string() }).passthrough().nullish(),
  triggerSetting: z.object({ isManual: z.boolean(), condition: z.number().int().nullish(),
    schedules: z.array(schedule).nullish(), things: z.array(target.passthrough()).nullish() }),
  actionSetting: z.object({
    things: z.array(target.extend(savedAction.shape)).nullish(),
    groups: z.array(referenceTarget.extend(savedAction.shape)).nullish(),
    smarts: z.array(referenceTarget.extend({ action: z.number().int().nullish(),
      delaySeconds: z.number().int().nullish() })).nullish(),
  }).nullish(),
});
const paged = z.object({ page: z.number().int(), total: z.number().int().nonnegative(), data: z.array(smartRow) });
const location = z.object({
  region: z.string().min(1), timeDiff: z.number().int(),
  latitude: z.number().int().nullish(), longitude: z.number().int().nullish(),
});
type Options = BodyOptions & GuardOptions & { account?: string; baseUrl?: string; scenesOnly?: boolean };

function localTimeZone(): z.infer<typeof location> {
  const year = new Date().getFullYear();
  const winter = new Date(year, 0, 1).getTimezoneOffset();
  const summer = new Date(year, 6, 1).getTimezoneOffset();
  return { region: new Intl.DateTimeFormat().resolvedOptions().timeZone, timeDiff: -Math.max(winter, summer) };
}

export async function automationsCommand(operation: string, selector: string | undefined, opts: Options): Promise<void> {
  if (!["list", "targets", "save", "run", "delete"].includes(operation)) {
    throw new UsageError("Use list, targets, save, run or delete.");
  }
  if (opts.scenesOnly && operation === "targets") throw new UsageError("Use list, save, run or delete for scenes.");
  if (opts.scenesOnly && operation === "list" && selector) throw new UsageError("Scene list takes no ID.");
  const r = reporter(opts);
  const write = operation !== "list" && operation !== "targets";
  if (write) assertWritable(opts);
  const body = await readJsonBody(opts);
  const form = operation === "save" ? scene.safeParse(body) : undefined;
  if (form && !form.success) throw new UsageError("Enter a valid automation body with name, enabled and actions.");
  if (opts.scenesOnly && form?.success && (form.data.schedules || form.data.triggers)) {
    throw new UsageError("Use automations save for a schedule or a trigger.");
  }
  if (operation !== "save" && body !== undefined) throw new UsageError("Only automation save takes a request body.");
  if ((operation === "run" || operation === "delete") && !selector) throw new UsageError("Pass the automation ID.");

  const cfg = resolveConfig(opts);
  const vendor = cloud(cfg, r);
  const session = await vendor.login(readAccount(cfg));
  const app = await vendor.appService(session);
  if (operation === "targets") {
    const rows = [...(await vendor.thingRegistry(session, app)).values()].map((row) => ({
      id: row.thingName, model: row.model, type: row.deviceType, modelId: row.thingModelId,
    }));
    if (!selector) {
      r.result(rows, rows.map((row) => `${row.model ?? row.type ?? "Device"} (${row.id})`).join("\n") || "No automation devices.");
      return;
    }
    const device = rows.find((row) => row.id === selector);
    if (!device?.modelId || !id.safeParse(device.modelId).success) {
      throw new ConfigError("No automation model for this device. Use the device ID from targets.");
    }
    const response = await app.request(`/v1/things/models/${device.modelId}`);
    const model = thingModel.safeParse(response.data);
    if (!model.success) throw new ConfigError("TP-Link returned an unexpected automation model.");
    r.result(model.data, JSON.stringify(model.data, null, 2));
    return;
  }
  async function list() {
    const rows = new Map<string, z.infer<typeof smartRow>>();
    let total: number | undefined;
    for (let page = 0; page < 100; page++) {
      const { data } = await app.request("/v1/smarts", { params: { page, pageSize: 20 } });
      const batch = paged.safeParse(data);
      if (!batch.success || batch.data.page !== page || (total !== undefined && batch.data.total !== total)) break;
      total = batch.data.total;
      for (const row of batch.data.data) {
        if (rows.has(row.id)) throw new ConfigError("The automation list changed during the read. Try again.");
        rows.set(row.id, row);
      }
      if (rows.size === total) return [...rows.values()];
      if (!batch.data.data.length || rows.size > total) break;
    }
    throw new ConfigError("TP-Link did not return a complete automation list.");
  }
  const current = await list();
  if (!write) {
    const visible = opts.scenesOnly ? current.filter((row) => row.triggerSetting.isManual) : current;
    r.result(visible, visible.map((row) => `${row.name.replace(/[\p{C}]/gu, " ")} (${row.id})  ${row.triggerSetting.isManual ? "scene" : "automation"}`).join("\n")
      || (opts.scenesOnly ? "No scenes." : "No scenes or automations."));
    return;
  }
  const config = form?.success ? form.data : undefined;
  const selected = current.find((row) => row.id === (config?.id ?? selector));
  if ((selector || config?.id) && !selected) throw new ConfigError("That automation ID was not found.");
  if (opts.scenesOnly && selected && !selected.triggerSetting.isManual) throw new ConfigError("That ID is an automation.");
  if (operation === "run" && !selected?.triggerSetting.isManual) throw new ConfigError("Only a manual scene can run on demand.");
  if (config && current.some((row) => row.id !== selected?.id && row.name.toLowerCase() === config.name.toLowerCase())) {
    throw new ConfigError("A scene or automation already has that name.");
  }
  const summary = `${operation} ${config?.name ?? selected?.name ?? ""} through TP-Link cloud.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  const answer = await confirmDestructive(summary, opts);
  if (!answer.confirmed) {
    const result = abortOutcome(answer.reason, "Automation change cancelled.");
    r.result(result, result.hint ?? result.summary);
    if (!result.ok) process.exitCode = 1;
    return;
  }
  const reference = (config?.id ?? selected?.id) ?? randomBytes(4).toString("hex");
  if (config) {
    type Catalog = Awaited<ReturnType<typeof vendor.deviceCatalog>>;
    type Registry = Awaited<ReturnType<typeof vendor.thingRegistry>>;
    let catalog: Catalog | undefined;
    let registry: Registry | undefined;
    async function thing(selector: string) {
      catalog ??= await vendor.deviceCatalog(session);
      const devices = catalog.filter((row) => row.id === selector || deviceNamesMatch(selector, row));
      if (devices.length > 1) throw new ConfigError("The automation device selector matches more than one device.");
      const device = devices[0];
      if (device?.id) {
        return { thingName: device.id, deviceType: device.type, model: device.model, hwVer: device.hardware,
          fwVer: device.firmware, isSubThing: false };
      }
      registry ??= await vendor.thingRegistry(session, app);
      const row = registry.get(selector);
      if (!row) throw new ConfigError("Could not identify an automation device. Use its MAC address or cloud device ID.");
      return { thingName: row.thingName, deviceType: row.deviceType, model: row.model,
        hwVer: row.hwVer, fwVer: row.fwVer, isSubThing: row.isSubThing, category: row.category };
    }
    let groups: Awaited<ReturnType<GroupsClient["list"]>> | undefined;
    const actionThings = [];
    const actionGroups = [];
    const actionScenes = [];
    for (const action of config.actions) {
      if ("scene" in action) {
        const row = current.find((candidate) => candidate.id === action.scene);
        if (!row?.triggerSetting.isManual || row.id === reference) {
          throw new ConfigError("Use the ID of a different manual scene for a scene action.");
        }
        actionScenes.push({ id: row.id, name: row.name, avatarUrl: row.avatarUrl ?? "",
          action: 2, delaySeconds: action.delaySeconds });
        continue;
      }
      const stateDesired = { on: action.on, brightness: action.brightness };
      if ("group" in action) {
        groups ??= await new GroupsClient(app).list();
        const matches = groups.filter((row) => row.id === action.group || row.name === action.group);
        const [row] = matches;
        if (!row || matches.length !== 1) throw new ConfigError("Use the ID of one existing action group.");
        actionGroups.push({ id: row.id, name: row.name, avatarUrl: row.avatarUrl ?? "",
          delaySeconds: action.delaySeconds, stateDesired });
      } else {
        actionThings.push({ ...await thing(action.device), delaySeconds: action.delaySeconds, stateDesired });
      }
    }
    const triggerThings: Array<{ thingName: string; event?: { name: string }; stateReported?: unknown }> = [];
    for (const { device, ...details } of config.triggers ?? []) {
      const { fwVer: _firmware, ...target } = await thing(device);
      triggerThings.push({ ...target, ...details });
    }
    const isManual = !config.schedules && !config.triggers;
    let appLocationInfo: z.infer<typeof location> | undefined;
    if (config.schedules || config.period) {
      const deviceId = actionThings[0]?.thingName ?? triggerThings[0]?.thingName;
      const setting = deviceId && id.safeParse(deviceId).success
        ? location.safeParse((await app.request(`/v1/things/${deviceId}/settings`)).data) : undefined;
      const needsSun = config.schedules?.some(({ mode }) => mode !== 0) ||
        (config.period && (config.period.startType !== 0 || config.period.endType !== 0));
      if (needsSun && (!setting?.success || setting.data.latitude == null || setting.data.longitude == null)) {
        throw new ConfigError("The automation needs a device with a location for sunrise or sunset.");
      }
      appLocationInfo = setting?.success ? setting.data : localTimeZone();
    }
    await app.request("/v1/smarts", { method: "PUT", body: {
      id: reference, name: config.name, enabled: config.enabled, appLocationInfo, effectivePeriod: config.period,
      triggerSetting: { isManual, schedules: config.schedules,
        things: triggerThings.length ? triggerThings : undefined,
        condition: isManual ? undefined : config.condition ?? 0 },
      actionSetting: {
        things: actionThings.length ? actionThings : undefined,
        groups: actionGroups.length ? actionGroups : undefined,
        smarts: actionScenes.length ? actionScenes : undefined,
      },
    } });
    const readback = (await list()).find((row) => row.id === reference);
    if (readback?.name !== config.name || readback.enabled !== config.enabled ||
        readback.triggerSetting.isManual !== isManual ||
        (config.condition !== undefined && readback.triggerSetting.condition !== config.condition) ||
        (config.period && !contains(readback.effectivePeriod, config.period)) ||
        (triggerThings.length && !contains(readback.triggerSetting.things, triggerThings.map(({ thingName, event, stateReported }) =>
          ({ thingName, event, stateReported })))) ||
        (actionGroups.length && !contains(readback.actionSetting?.groups,
          actionGroups.map(({ id, stateDesired }) => ({ id, stateDesired })))) ||
        (actionScenes.length && !contains(readback.actionSetting?.smarts,
          actionScenes.map(({ id, action }) => ({ id, action })))) ||
        (config.schedules && JSON.stringify(readback.triggerSetting.schedules) !== JSON.stringify(config.schedules))) {
      throw new ConfigError("TP-Link did not confirm the automation settings.");
    }
  } else if (operation === "run") {
    await app.request(`/v1/smarts/${reference}/exec`, { method: "POST" });
  } else {
    await app.request(`/v1/smarts/${reference}`, { method: "DELETE" });
    if ((await list()).some((row) => row.id === reference)) throw new ConfigError("TP-Link did not confirm deletion.");
  }
  printDryRun(dryRunSummary(true, "TP-Link accepted the automation request."), false, r, { id: reference });
}

function contains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length &&
      expected.every((entry, index) => contains(actual[index], entry));
  }
  if (typeof expected === "object" && expected !== null) {
    if (typeof actual !== "object" || actual === null) return false;
    const fields = actual as Record<string, unknown>;
    return Object.entries(expected).every(([key, value]) => value === undefined || contains(fields[key], value));
  }
  return actual === expected;
}
