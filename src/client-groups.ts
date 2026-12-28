import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { AppClient } from "./client-cloud.js";
import { ConfigError } from "./errors.js";

const groupId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const thingId = z.string().min(1);
const group = z.object({
  id: groupId,
  name: z.string(),
  avatarUrl: z.string().nullish(),
  familyId: z.string().nullish(),
  roomId: z.string().nullish(),
  things: z.array(z.object({ thingName: thingId })).nullish(),
  stateDesired: z.record(z.string(), z.unknown()).nullish(),
  presets: z.unknown().optional(),
});
const place = z.object({ id: groupId, name: z.string() });
const home = place.extend({
  default: z.boolean().optional(),
  rooms: z.array(place).nullish(),
});
export type CloudGroup = z.infer<typeof group>;
export type GroupThing = { thingName: string; deviceType?: string; model: string; hwVer?: string };
const brightness = z.number().int().min(1).max(100);
export const groupPresets = z.strictObject({
  brightness: z.array(brightness).max(30),
  states: z.array(z.strictObject({
    on: z.boolean().optional(), brightness: brightness.optional(),
    hue: z.number().int().min(0).max(360).optional(),
    saturation: z.number().int().min(0).max(100).optional(),
    color_temp: z.number().int().min(0).max(10000).optional(),
  }).refine((state) => Object.keys(state).length > 0)).max(30),
});

export class GroupsClient {
  constructor(private readonly client: AppClient) {}

  list() {
    return this.pages("/v2/groups", group);
  }

  homes() {
    return this.pages("/v1/families", home);
  }

  async create(name: string, familyId: string, roomId: string, things: GroupThing[]): Promise<string> {
    const id = randomBytes(4).toString("hex");
    await this.client.request("/v2/groups", {
      method: "PUT", body: { id, name, familyId, roomId, things,
        groupType: "TAPO_V2", avatarUrl: "bulb", isCommon: true },
    });
    return id;
  }

  async add(id: string, thing: GroupThing): Promise<void> {
    await this.client.request("/v2/groups/things", {
      method: "POST", body: { groupIds: [id], things: [thing] },
    });
  }

  async remove(id: string, thingName: string): Promise<void> {
    await this.client.request(`/v2/groups/${id}/things`, {
      method: "DELETE", body: { thingNames: [thingName] },
    });
  }

  async delete(id: string): Promise<void> {
    await this.client.request("/v2/groups", { method: "DELETE", params: { groupIds: id } });
  }

  async rename(id: string, name: string): Promise<void> {
    await this.client.request("/v2/groups", { method: "PATCH", params: { groupIds: id }, body: { name } });
  }

  async move(id: string, familyId: string, roomId: string): Promise<void> {
    await this.client.request("/v2/groups", {
      method: "PATCH", params: { groupIds: id }, body: { familyId, roomId },
    });
  }

  async setDesiredState(id: string, stateDesired: Record<string, unknown>): Promise<void> {
    await this.client.request("/v2/groups", { method: "PATCH", params: { groupIds: id }, body: { stateDesired } });
  }

  async setPresets(id: string, presets: z.infer<typeof groupPresets>): Promise<void> {
    await this.client.request("/v2/groups", { method: "PATCH", params: { groupIds: id }, body: { presets } });
  }

  private async pages<T extends { id: string }>(path: string, schema: z.ZodType<T>): Promise<T[]> {
    const pageSchema = z.object({ page: z.number().int(), total: z.number().int().nonnegative(), data: z.array(schema) });
    const all = new Map<string, T>();
    let total: number | undefined;
    for (let page = 0; page < 100; page++) {
      const { data } = await this.client.request(path, { params: { page, pageSize: 20 } });
      const result = pageSchema.safeParse(data);
      if (!result.success || result.data.page !== page || (total !== undefined && result.data.total !== total)) {
        throw new ConfigError("TP-Link returned an unexpected list. Try again.");
      }
      total = result.data.total;
      for (const row of result.data.data) {
        if (all.has(row.id)) throw new ConfigError("The list changed while it was being read. Try again.");
        all.set(row.id, row);
      }
      if (all.size === total) return [...all.values()];
      if (!result.data.data.length || all.size > total) break;
    }
    throw new ConfigError("TP-Link did not return a complete list.");
  }
}
