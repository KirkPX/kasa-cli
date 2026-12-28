import { afterEach, describe, expect, it, vi } from "vitest";
import { groupsCommand, renameCommand } from "../src/cli/commands/groups.js";

const baseUrl = "http://127.0.0.1:9";
const name = "Porch";
const mac = "00:11:22:33:44:55";
const otherMac = "00:11:22:33:44:66";
const first = { deviceId: "plug1", deviceMac: mac, deviceModel: "EP25", deviceType: "SMART.KASAPLUG",
  alias: "TGFtcA==", deviceHwVer: "2.6", status: 0 };
const second = { ...first, deviceId: "plug2", deviceMac: otherMac, alias: "RmFu" };
type Group = { id: string; name: string; familyId: string; roomId?: string; things: { thingName: string }[] };
const existing: Group = { id: "GroupOne", name, familyId: "HomeOne", things: [{ thingName: first.deviceId }] };
const opts = { baseUrl, yes: true, json: true };
const payload = { kind: "create" as const, name, devices: [mac, otherMac], room: name };

function fakeCloud(seed: Group[] = [], roomIds = ["RoomOne", "RoomOne"]) {
  vi.stubEnv("KASA_EMAIL", "tester@example.test");
  vi.stubEnv("KASA_PASSWORD", "fixture-password");
  vi.stubEnv("KASA_CLOUD_ACCESS_KEY", "fixture-access");
  vi.stubEnv("KASA_CLOUD_SIGNING_KEY", "fixture-signing");
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  const writes: { method: string; path: string; body: unknown }[] = [];
  const groups = structuredClone(seed);
  const devices = structuredClone([first, second]);
  const power = new Map(devices.map((device) => [device.deviceId, false]));
  let term: string | null;
  const fetcher = vi.fn(async (input: string, request: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname;
    const method = request.method ?? "";
    const body = request.body ? JSON.parse(String(request.body)) : undefined;
    const headers = new Headers(request.headers);
    const empty = () => new Response(null, { status: 204 });
    const signed = (result?: unknown) => Response.json({ error_code: 0, result });
    const page = (data: unknown[]) => Response.json({ page: +url.searchParams.get("page")!, total: data.length, data });
    switch (path) {
      case "/api/v2/account/getAccountStatusAndUrl": return signed({ appServerUrl: baseUrl });
      case "/api/v2/account/login":
        term = url.searchParams.get("termID");
        return signed({ token: "fixture-session" });
      case "/api/v2/account/getAccountInfo":
        expect(url.searchParams.get("termID")).toBe(term);
        return signed({});
      case "/api/v2/common/getAppServiceUrl":
        return signed({ serviceUrls: { "nbu.iot-app-server.app-v2": baseUrl } });
      case "/api/v2/common/getDeviceList": return signed({ deviceList: devices });
      case "/api/v2/common/setAlias":
        writes.push({ path, method, body });
        devices.find((device) => device.deviceId === body.deviceId)!.alias = body.alias;
        return signed();
    }
    expect(headers.get("authorization")).toBe("ut|fixture-session");
    expect(headers.get("app-cid")).toBe(`app:Kasa_Android_Mix:${term}`);
    if (path === "/v1/families") return page([{ id: "HomeOne", name: "", default: true,
      rooms: [{ id: "RoomOne", name }] }]);
    if (path === "/v2/things") return page([first, second].map((device, index) => ({
      thingName: device.deviceId, familyId: "HomeOne", roomId: roomIds[index],
    })));
    if (path === "/v2/groups" && method === "GET") return page(groups);
    if (path === "/v1/things/shadows" && method === "GET") {
      const id = url.searchParams.get("thingNames")!;
      return Response.json({ shadows: [{ thingName: id, version: 5, state: { reported: { on: power.get(id) } } }] });
    }
    writes.push({ path, method, body });
    if (path.endsWith("/shadows") && method === "PATCH") {
      power.set(path.split("/")[3]!, body.state.desired.on);
      return empty();
    }
    if (path === "/v2/groups" && method === "PUT") {
      groups.push(body);
      return empty();
    }
    if (path === "/v2/groups" && method === "DELETE") {
      groups.splice(groups.findIndex(({ id }) => id === url.searchParams.get("groupIds")), 1);
      return empty();
    }
    if (path === "/v2/groups" && method === "PATCH") {
      Object.assign(groups.find(({ id }) => id === url.searchParams.get("groupIds"))!, body);
      return empty();
    }
    if (path === "/v2/groups/things" && method === "POST") {
      groups.find(({ id }) => body.groupIds.includes(id))!.things.push(...body.things);
      return empty();
    }
    if (path.endsWith("/things") && method === "DELETE") {
      const group = groups.find(({ id }) => path.endsWith(`/${id}/things`))!;
      group.things = group.things.filter(({ thingName }) => !body.thingNames.includes(thingName));
      return empty();
    }
    throw new Error("Unexpected request");
  });
  vi.stubGlobal("fetch", fetcher);
  return { output, writes, fetcher, groups, power };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe("Kasa cloud groups and names", () => {
  it("creates one group in the selected room and verifies the names and members", async () => {
    const fake = fakeCloud();
    await groupsCommand(payload, opts);
    await groupsCommand(payload, opts);
    await groupsCommand({ kind: "list" }, { ...opts, readOnly: true });
    expect(fake.writes).toEqual([{ method: "PUT", path: "/v2/groups", body: expect.objectContaining({
      id: expect.stringMatching(/^[0-9a-f]{8}$/), name, familyId: "HomeOne", roomId: "RoomOne",
      groupType: "TAPO_V2", things: [
        { thingName: "plug1", deviceType: "SMART.KASAPLUG", model: "EP25", hwVer: "2.6" },
        { thingName: "plug2", deviceType: "SMART.KASAPLUG", model: "EP25", hwVer: "2.6" },
      ],
    }) }]);
    const calls = fake.output.mock.calls.map(([result]) => JSON.parse(result));
    expect(calls[0]).toMatchObject({ changed: true, group: { name, devices: [{ name: "Lamp", mac }, { name: "Fan", mac: otherMac }] } });
    expect(calls[1]).toMatchObject({ changed: false });
    expect(calls[2]).toMatchObject([{ name, roomId: "RoomOne" }]);
  });

  it("lists duplicates with members and requires a group ID before a change", async () => {
    const fake = fakeCloud([existing, { ...existing, id: "GroupTwo", name: name.toUpperCase(),
      things: [{ thingName: second.deviceId }] }]);
    await groupsCommand({ kind: "list" }, opts);
    expect(JSON.parse(fake.output.mock.calls[0]![0])).toMatchObject([
      { id: "GroupOne", devices: [{ mac }] }, { id: "GroupTwo", devices: [{ mac: otherMac }] },
    ]);
    await expect(groupsCommand({ kind: "delete", group: name }, opts)).rejects.toThrow("More than one");
    await expect(groupsCommand(payload, opts)).rejects.toThrow("More than one");
    expect(fake.writes).toEqual([]);
  });

  it("uses the devices' shared room when no room is specified", async () => {
    const fake = fakeCloud();
    await groupsCommand({ ...payload, room: undefined }, opts);
    expect(fake.groups).toMatchObject([{ name, roomId: "RoomOne" }]);
  });

  it("asks for a room when the devices have different rooms", async () => {
    const fake = fakeCloud([], ["RoomOne", "OtherRoom"]);
    await expect(groupsCommand({ ...payload, room: undefined }, opts)).rejects.toThrow("Choose an existing room");
    expect(fake.writes).toEqual([]);
  });

  it("adds and removes only the selected member, then deletes the selected group", async () => {
    const fake = fakeCloud([existing]);
    await groupsCommand({ kind: "add", group: name, device: otherMac }, opts);
    await groupsCommand({ kind: "add", group: name, device: otherMac }, opts);
    await groupsCommand({ kind: "remove", group: existing.id, device: mac }, opts);
    expect(fake.groups[0]?.things).toMatchObject([{ thingName: "plug2" }]);
    await groupsCommand({ kind: "delete", group: existing.id }, opts);
    expect(fake.writes.map(({ method, path }) => [method, path])).toEqual([
      ["POST", "/v2/groups/things"], ["DELETE", "/v2/groups/GroupOne/things"], ["DELETE", "/v2/groups"],
    ]);
    expect(fake.groups).toEqual([]);
  });

  it("renames an exact group and preserves its devices", async () => {
    const fake = fakeCloud([existing]);
    await groupsCommand({ kind: "rename", group: existing.id, name: "Workshop" }, opts);
    expect(fake.groups).toMatchObject([{ id: existing.id, name: "Workshop", things: existing.things }]);
    expect(fake.writes).toHaveLength(1);
    await groupsCommand({ kind: "move", group: existing.id, room: name }, opts);
    expect(fake.groups).toMatchObject([{ id: existing.id, name: "Workshop", roomId: "RoomOne", things: existing.things }]);
  });

  it("previews group power without writing and verifies every member before saving group state", async () => {
    const fake = fakeCloud([{ ...existing, things: [{ thingName: "plug1" }, { thingName: "plug2" }] }]);
    await groupsCommand({ kind: "on", group: name }, { ...opts, dryRun: true });
    expect(fake.writes).toHaveLength(0);
    await groupsCommand({ kind: "on", group: name }, opts);
    expect([...fake.power.values()]).toEqual([true, true]);
    expect(fake.writes.at(-1)).toEqual({ method: "PATCH", path: "/v2/groups", body: { stateDesired: { on: true } } });
    await groupsCommand({ kind: "off", group: name }, opts);
    expect([...fake.power.values()]).toEqual([false, false]);
  });

  it("writes group presets through the app's group update and reads them back", async () => {
    const fake = fakeCloud([existing]);
    const preset = { brightness: [20, 70], states: [{ brightness: 40, color_temp: 2750 }] };
    await groupsCommand({ kind: "presets-set", group: name }, { ...opts, data: JSON.stringify(preset) });
    await groupsCommand({ kind: "presets", group: name }, opts);
    expect(fake.writes).toEqual([{ method: "PATCH", path: "/v2/groups", body: { presets: preset } }]);
    expect(JSON.parse(fake.output.mock.calls.at(-1)![0])).toEqual(preset);
  });

  it("keeps dry runs and missing confirmation read-only, and blocks read-only mode before login", async () => {
    const fake = fakeCloud([existing]);
    const action = { kind: "delete" as const, group: name };
    await expect(groupsCommand(action, { ...opts, readOnly: true })).rejects.toThrow("Read-only");
    expect(fake.fetcher).not.toHaveBeenCalled();
    await groupsCommand(action, { ...opts, dryRun: true });
    await groupsCommand(action, { ...opts, yes: false });
    expect(JSON.parse(fake.output.mock.calls[0]![0])).toMatchObject({ dryRun: true, changed: false });
    expect(JSON.parse(fake.output.mock.calls[1]![0])).toMatchObject({ aborted: true, changed: false });
    expect(fake.writes).toEqual([]);
  });

  it("renames only the selected device and skips an already correct cloud name", async () => {
    const fake = fakeCloud();
    await renameCommand(mac, "Desk", { ...opts, dryRun: true });
    await renameCommand(mac, "Desk", opts);
    await renameCommand(mac, "Desk", opts);
    expect(fake.writes).toEqual([{ path: "/api/v2/common/setAlias", method: "POST",
      body: { deviceId: first.deviceId, alias: "RGVzaw==" } }]);
  });
});
