import { z } from "zod";
import type { Feature, FeatureRpc } from "./device-features.js";
import { ConfigError } from "./errors.js";

const sysinfo = { module: "system", method: "get_sysinfo" };
const int = (min: number, max: number) => z.number().int().min(min).max(max);
const level = int(1, 100);
const color = { hue: int(0, 360), saturation: int(0, 100) };
const lightValues = z.object({ ...color, brightness: int(0, 100), color_temp: int(0, 10000) });
const legacyOn = z.union([z.literal(0), z.literal(1)]);
const lightState = z.union([
  lightValues.extend({ device_on: z.boolean() }).transform(({ device_on, ...light }) => ({ on: device_on, ...light })),
  z.object({ light_state: z.union([
    lightValues.extend({ on_off: legacyOn }).transform(({ on_off, ...light }) => ({ on: on_off === 1, ...light })),
    z.object({ on_off: z.literal(0), dft_on_state: lightValues }).transform(({ dft_on_state }) =>
      ({ on: false, ...dft_on_state })),
  ]) }).transform(({ light_state }) => light_state),
]);
const legacyLight = {
  module: "smartlife.iot.smartbulb.lightingservice", method: "transition_light_state",
  strip: { module: "smartlife.iot.lightStrip", method: "set_light_state" },
};
function lightChange(input: Feature["input"], colorTemp?: number): Feature {
  return {
    method: "set_device_info", write: true, input,
    params: (body) => colorTemp === undefined ? body : { ...body, color_temp: colorTemp },
    legacy: (body) => ({ ...legacyLight, params: {
      ...body, ...(colorTemp === undefined ? {} : { color_temp: colorTemp }), on_off: 1, ignore_default: 1,
    } }),
  };
}

const childId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const child = z.object({
  id: childId, on: z.boolean(), kind: z.enum(["outlet", "fan", "dimmer"]),
  name: z.string().optional(), speed: int(0, 4).optional(), sleep: z.boolean().optional(),
  brightness: int(0, 100).optional(),
});
type Child = z.infer<typeof child>;
const legacyChildren = z.object({ children: z.array(z.object({ id: childId, state: legacyOn, alias: z.string().optional() })) });
const modernPage = z.object({
  start_index: z.number().int().nonnegative(), sum: z.number().int().nonnegative().max(100),
  child_device_list: z.array(z.object({
    device_id: childId, device_on: z.boolean(), category: z.string(), brightness: int(0, 100).optional(),
    fan_speed_level: int(0, 4).optional(), fan_sleep_mode_on: z.boolean().optional(),
  })),
});
const childReply = z.object({ responseData: z.object({ error_code: z.literal(0) }) });
async function readChildren(rpc: FeatureRpc): Promise<{ legacy: boolean; entries: Child[] }> {
  const params = { start_index: 0 };
  const first = await rpc("get_child_device_list", params, sysinfo);
  const legacy = legacyChildren.safeParse(first);
  if (legacy.success) {
    const entries = legacy.data.children.map(({ id, state, alias }): Child => ({ id, on: state === 1, kind: "outlet", name: alias }));
    if (new Set(entries.map(({ id }) => id)).size !== entries.length) throw new ConfigError("The device returned duplicate outlet IDs.");
    return { legacy: true, entries };
  }
  const ids = new Set<string>();
  const entries: Child[] = [];
  let reply = first;
  let total: number | undefined;
  for (let start = 0; start < 100;) {
    const page = modernPage.safeParse(reply);
    if (!page.success || page.data.start_index !== start || (total !== undefined && page.data.sum !== total)) break;
    total = page.data.sum;
    const rows = page.data.child_device_list;
    for (const row of rows) {
      if (ids.has(row.device_id)) throw new ConfigError("The device returned duplicate child IDs.");
      ids.add(row.device_id);
      const kind = row.category.endsWith(".sub-fan") ? "fan" : row.category.endsWith(".sub-dimmer") ? "dimmer"
        : /(?:^|\.)plug(?:\.|$)|\.sub-plug$/.test(row.category) ? "outlet" : undefined;
      if (kind) entries.push({ id: row.device_id, on: row.device_on, kind,
        speed: row.fan_speed_level === undefined ? undefined : row.device_on ? row.fan_speed_level : 0,
        sleep: row.fan_sleep_mode_on, brightness: row.brightness });
    }
    start += rows.length;
    if (start === total) return { legacy: false, entries };
    if (!rows.length || start > total) break;
    reply = await rpc("get_child_device_list", { start_index: start });
  }
  throw new ConfigError("The device did not return a complete outlet and fan list.");
}

function changeChild(
  kind: Child["kind"], input: Feature["input"], getParams: (body: Record<string, unknown>) => object,
): Feature {
  return {
    method: "control_child", write: true, input,
    async query(rpc, body) {
      const { legacy, entries } = await readChildren(rpc);
      const selected = entries.find((entry) => entry.id === body.id && entry.kind === kind);
      if (!selected) throw new ConfigError(`No such ${kind} on this device. Use the ID from the outlets list.`);
      const params = getParams(body);
      if (legacy) {
        await rpc("control_child", undefined, {
          module: "system", method: "set_relay_state", params: { state: body.on === true ? 1 : 0 }, childId: selected.id,
        });
        return;
      }
      const reply = await rpc("control_child", {
        device_id: selected.id, requestData: { method: "set_device_info", params },
      });
      if (!childReply.safeParse(reply).success) throw new ConfigError("The device did not confirm the child setting.");
    },
  };
}

const effect = z.object({ lighting_effect_state: z.object({
  id: z.string(), name: z.string(), enable: legacyOn, custom: legacyOn, brightness: int(0, 100),
}) }).transform(({ lighting_effect_state }) => lighting_effect_state);
const effectInput = z.strictObject({ enabled: z.boolean(), brightness: level.optional() });
const aurora = {
  custom: 0, id: "xqUxDhbAhNLqulcuRMyPBmVGyTOyEMEu", name: "Aurora", segments: [0],
  expansion_strategy: 1, type: "sequence", duration: 0, transition: 1500, direction: 4, spread: 7,
  repeat_times: 0, sequence: [[120, 100, 100], [240, 100, 100], [260, 100, 100], [280, 100, 100]],
};
const effectService = "smartlife.iot.lighting_effect";

export const modelFeatures = {
  light: { method: "get_device_info", output: lightState, legacy: () => sysinfo },
  "color-set": lightChange(z.strictObject({ ...color, brightness: level.optional() }), 0),
  "temperature-set": lightChange(z.strictObject({ color_temp: int(2000, 9000), brightness: level.optional() })),
  "strip-effect": { method: "get_device_info", legacyOnly: true, output: effect, legacy: () => sysinfo },
  "strip-aurora-set": {
    method: "set_lighting_effect", legacyOnly: true, input: effectInput, write: true,
    async query(rpc, { enabled, brightness }) {
      const previous = effect.safeParse(await rpc("get_device_info", undefined, sysinfo));
      if (!previous.success) throw new ConfigError("The device did not report a supported light strip effect.");
      return rpc("set_lighting_effect", undefined, { module: effectService, method: "set_lighting_effect",
        params: { ...aurora, enable: enabled === true ? 1 : 0, brightness: brightness ?? 100 },
      });
    },
  },
  outlets: {
    method: "get_child_device_list", output: z.array(child),
    query: async (rpc) => (await readChildren(rpc)).entries,
  },
  "outlet-set": changeChild("outlet", z.strictObject({ id: childId, on: z.boolean() }), ({ on }) => ({ device_on: on })),
  "fan-speed-set": changeChild("fan", z.strictObject({ id: childId, speed: int(0, 4) }), ({ speed }) =>
    speed === 0 ? { device_on: false } : { device_on: true, fan_speed_level: speed }),
  "fan-sleep-set": changeChild("fan", z.strictObject({ id: childId, enabled: z.boolean() }), ({ enabled }) =>
    ({ fan_sleep_mode_on: enabled })),
  "child-brightness-set": changeChild("dimmer", z.strictObject({ id: childId, brightness: level }), ({ brightness }) =>
    ({ brightness })),
} satisfies Record<string, Feature>;
