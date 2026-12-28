import { afterEach, describe, expect, it, vi } from "vitest";
import { automationsCommand } from "../src/cli/commands/automations.js";
import { roomsCommand } from "../src/cli/commands/rooms.js";
import { sharingCommand } from "../src/cli/commands/sharing.js";

const baseUrl = "http://127.0.0.1:9";
const opts = { json: true, yes: true, baseUrl };
const mac = "00:11:22:33:44:55";
const recipient = "guest@example.test";
type Room = { id: string; name: string };
type Smart = { id: string; name: string; enabled: boolean; triggerSetting: { isManual: boolean } };

function fakeCloud(deviceRegion = "America/Toronto") {
  for (const [key, value] of Object.entries({
    KASA_EMAIL: "tester@example.test", KASA_PASSWORD: "fake-password",
    KASA_CLOUD_ACCESS_KEY: "fake-access", KASA_CLOUD_SIGNING_KEY: "fake-signing",
  })) vi.stubEnv(key, value);
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  const writes: Array<[string, string, any]> = [];
  const rooms: Room[] = [{ id: "room1", name: "Desk" }];
  const scenes: Smart[] = [];
  let roomId: string | null = null;
  const fetcher = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname;
    const method = init.method!;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const envelope = (result: unknown) => Response.json({ error_code: 0, result });
    const page = (data: unknown[]) => Response.json({ page: 0, total: data.length, data });
    const done = () => new Response(null, { status: 204 });
    if (path.endsWith("getAccountStatusAndUrl")) return envelope({ appServerUrl: baseUrl });
    if (path.endsWith("/login")) return envelope({ token: "fixture" });
    if (path.endsWith("/getAccountInfo")) return envelope({});
    if (path.endsWith("getAppServiceUrl")) return envelope({ serviceUrls: { "nbu.iot-app-server.app-v2": baseUrl } });
    if (path.endsWith("getDeviceList")) return envelope({ deviceList: [{
      deviceId: "thing1", deviceMac: mac, deviceName: "Lamp", deviceModel: "EP25", status: 0,
      deviceType: "SMART.KASAPLUG", deviceHwVer: "2.6", fwVer: "1.0",
    }] });
    if (path === "/v1/families") return page([{ id: "home1", name: "", default: true, rooms }]);
    if (path === "/v2/things") return page([{ thingName: "thing1", familyId: "home1", roomId },
      { thingName: "motion1", isSubThing: true, thingModelId: "sensor-model", deviceType: "SMART.TAPOSENSOR", category: "subg.trigger.motion-sensor" }]);
    if (path === "/v1/things/models/sensor-model") return Response.json({
      events: [{ id: "motion" }], properties: [{ id: "on", dataType: "bool", accessMode: "READ" }],
    });
    if (/^\/v1\/things\/(thing1|motion1)\/settings$/.test(path) && method === "GET") {
      return Response.json({ region: deviceRegion, timeDiff: -300, latitude: 0, longitude: 0 });
    }
    if (path === "/v2/groups" && method === "GET") return page([{ id: "group1", name: "Porch", avatarUrl: "bulb" }]);
    if (path === "/v1/smarts" && method === "GET") return page(scenes);
    if (path === "/v1/things/share" && method === "GET") return page(url.searchParams.get("shareRole") === "sharer"
      ? [{ shareId: "invitation", thingName: "thing1", shareStatus: "ready" }] : []);
    writes.push([method, path, body]);
    if (path === "/v1/families/home1/rooms" && method === "PUT") {
      const old = rooms.find((room) => room.id === body.id);
      if (old) old.name = body.name;
      else rooms.push(body);
    } else if (path.startsWith("/v1/families/home1/rooms/") && method === "DELETE") {
      rooms.splice(rooms.findIndex((room) => room.id === path.split("/").at(-1)), 1);
    } else if (path === "/v1/families/thing-settings" && method === "POST") {
      expect(body.thingNames).toEqual(["thing1"]);
      roomId = body.roomId;
    } else if (path === "/v1/smarts" && method === "PUT") scenes.push(body);
    else if (path.startsWith("/v1/smarts/") && method === "DELETE") {
      scenes.splice(scenes.findIndex((scene) => scene.id === path.split("/").at(-1)), 1);
    } else if (path === "/v1/things/share" && method === "PUT") {
      return Response.json({ launchList: [{ thingName: "thing1" }], failList: [] });
    } else if (path === "/v1/things/share" && method === "POST") {
      return Response.json({ handleList: [{ shareId: "invitation", code: 0 }] });
    }
    return done();
  });
  vi.stubGlobal("fetch", fetcher);
  return { output, writes, scenes, rooms, fetcher };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Kasa house cloud features", () => {
  it("creates a room, moves a device, refuses to delete while occupied, then renames and deletes the empty room", async () => {
    const f = fakeCloud();
    await roomsCommand({ kind: "create", room: "Workshop" }, opts);
    await roomsCommand({ kind: "move", room: "Workshop", device: mac }, opts);
    await expect(roomsCommand({ kind: "delete", room: "Workshop" }, opts)).rejects.toThrow("Move the devices out");
    await roomsCommand({ kind: "move", room: "Desk", device: mac }, opts);
    await roomsCommand({ kind: "rename", room: "Workshop", name: "Studio" }, opts);
    await roomsCommand({ kind: "delete", room: "Studio" }, opts);
    expect(f.rooms).toEqual([{ id: "room1", name: "Desk" }]);
    expect(f.writes.map(([method]) => method)).toEqual(["PUT", "POST", "POST", "PUT", "DELETE"]);
  });

  it("saves a scheduled automation and can run a manual scene by ID", async () => {
    const f = fakeCloud();
    const body = { name: "Porch", enabled: true, actions: [{ device: mac, on: true }] };
    await automationsCommand("save", undefined, { ...opts, data: JSON.stringify({
      ...body, schedules: [{ mode: 2, daysOfWeek: 127, offsetMins: 10 }],
    }) });
    expect(f.writes[0]?.[2]).toMatchObject({
      triggerSetting: { isManual: false, condition: 0, schedules: [{ mode: 2, daysOfWeek: 127, offsetMins: 10 }] },
      appLocationInfo: { region: "America/Toronto", timeDiff: -300 },
      actionSetting: { things: [{ thingName: "thing1", stateDesired: { on: true } }] },
    });
    await expect(automationsCommand("run", f.scenes[0]!.id, opts)).rejects.toThrow("Only a manual scene");
    await automationsCommand("save", undefined, { ...opts, data: JSON.stringify({ ...body, name: "Welcome" }) });
    const id = f.scenes[1]!.id;
    await automationsCommand("run", id, opts);
    await automationsCommand("delete", id, opts);
    expect(f.writes.at(-2)?.slice(0, 2)).toEqual(["POST", `/v1/smarts/${id}/exec`]);
    expect(f.scenes).toHaveLength(1);
  });

  it("uses the computer's time zone for a fixed-time automation when the device has none", async () => {
    const f = fakeCloud("");
    await automationsCommand("save", undefined, { ...opts, data: JSON.stringify({
      name: "Porch", enabled: false, actions: [{ device: mac, on: true }],
      schedules: [{ mode: 0, daysOfWeek: 127, time: 720 }],
    }) });
    expect(f.writes[0]?.[2]).toMatchObject({ enabled: false, appLocationInfo: {
      region: new Intl.DateTimeFormat().resolvedOptions().timeZone, timeDiff: expect.any(Number),
    } });
  });

  it("saves and confirms an automation with a sensor event, device state, group, scene and custom period", async () => {
    const f = fakeCloud();
    f.scenes.push({ id: "scene1", name: "Good night", enabled: true, triggerSetting: { isManual: true } });
    const state = { key: "on", dataType: "BOOL", op: "EQ", value: { data: "true" } };
    const period = { periodType: "CUSTOM", daysOfWeek: 62, startType: 0, endType: 0,
      customTime: { startTime: 480, endTime: 1260 } };
    const data = JSON.stringify({ name: "Motion", enabled: false, condition: 1, period,
      triggers: [{ device: "motion1", event: { name: "motion" } },
        { device: mac, stateReported: { stateList: [state] } }],
      actions: [{ group: "group1", on: false }, { scene: "scene1", delaySeconds: 4 }],
    });
    await automationsCommand("save", undefined, { ...opts, data, dryRun: true });
    expect(f.writes).toHaveLength(0);
    await expect(automationsCommand("save", undefined, { ...opts, data, readOnly: true })).rejects.toThrow();
    expect(f.writes).toHaveLength(0);
    await automationsCommand("save", undefined, { ...opts, data });
    expect(f.writes).toHaveLength(1);
    expect(f.writes[0]?.[2]).toMatchObject({
      effectivePeriod: period, enabled: false,
      triggerSetting: { isManual: false, condition: 1, things: [
        { thingName: "motion1", isSubThing: true, event: { name: "motion" } },
        { thingName: "thing1", stateReported: { stateList: [state] } },
      ] },
      actionSetting: { groups: [{ id: "group1", name: "Porch", avatarUrl: "bulb", delaySeconds: 0,
        stateDesired: { on: false } }],
        smarts: [{ id: "scene1", name: "Good night", action: 2, delaySeconds: 4 }],
      },
    });
  });

  it("lists automation devices and reads the vendor's supported events and properties", async () => {
    const f = fakeCloud();
    await automationsCommand("targets", undefined, opts);
    expect(JSON.parse(f.output.mock.calls[0]![0])).toContainEqual(expect.objectContaining({ id: "motion1" }));
    await automationsCommand("targets", "motion1", opts);
    expect(JSON.parse(f.output.mock.calls[1]![0])).toEqual({
      events: [{ id: "motion" }], properties: [{ id: "on", dataType: "bool", accessMode: "READ" }],
    });
    expect(f.writes).toHaveLength(0);
  });

  it("requires an existing manual scene and a trigger for a custom period", async () => {
    const f = fakeCloud();
    f.scenes.push({ id: "scheduled", name: "Timer", enabled: false, triggerSetting: { isManual: false } });
    const form = { name: "Test", enabled: false, actions: [{ scene: "scheduled" }] };
    await expect(automationsCommand("save", undefined, { ...opts, data: JSON.stringify(form) }))
      .rejects.toThrow("different manual scene");
    await expect(automationsCommand("save", undefined, { ...opts, data: JSON.stringify({
      ...form, period: { periodType: "CUSTOM", daysOfWeek: 62, startType: 0, endType: 0,
        customTime: { startTime: 480, endTime: 1260 } },
    }) })).rejects.toThrow("valid automation body");
    expect(f.writes).toHaveLength(0);
  });

  it("uses the app invitation and revoke shapes and keeps a dry-run read-only", async () => {
    const f = fakeCloud();
    await sharingCommand("invite", mac, recipient, { ...opts, dryRun: true });
    expect(f.writes).toHaveLength(0);
    await sharingCommand("invite", mac, recipient, opts);
    await sharingCommand("accept", "invitation", undefined, opts);
    await sharingCommand("reject", "invitation", undefined, opts);
    await sharingCommand("revoke", mac, recipient, opts);
    expect(f.writes).toEqual([
      ["PUT", "/v1/things/share", { shareList: [{ thingName: "thing1", deviceType: "SMART.KASAPLUG", isSubThing: false,
        sharerUserName: recipient, appCategory: "TP-Link_Tapo", shareExpires: 432000 }] }],
      ["POST", "/v1/things/share", { shareList: [{ shareId: "invitation", action: "ACCEPT" }] }],
      ["POST", "/v1/things/share", { shareList: [{ shareId: "invitation", action: "REJECT" }] }],
      ["DELETE", "/v1/things/thing1/users", { ownerAccount: "tester@example.test", isSubThing: false,
        userAccountList: [{ userAccount: recipient }] }],
    ]);
  });
});
