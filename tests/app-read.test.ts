import { afterEach, expect, it, vi } from "vitest";
import { appWrite } from "../src/cli/commands/app-write.js";
import { appRead } from "../src/cli/commands/app-read.js";

const base = "http://127.0.0.1:9";
function fake(result: unknown, method = "GET") {
  for (const [k, v] of Object.entries({
    KASA_EMAIL: "owner@example.test", KASA_PASSWORD: "test-password",
    KASA_CLOUD_ACCESS_KEY: "test-access", KASA_CLOUD_SIGNING_KEY: "test-signing",
  })) vi.stubEnv(k, v);
  const paths: URL[] = [];
  const bodies: unknown[] = [];
  const fetcher = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const envelope = (body: unknown) => Response.json({ error_code: 0, result: body });
    if (url.pathname.endsWith("/getAccountStatusAndUrl")) return envelope({ appServerUrl: base });
    if (url.pathname.endsWith("/login")) return envelope({ token: "test-token" });
    if (url.pathname.endsWith("/getAppServiceUrl")) return envelope({ serviceUrls: { "nbu.iot-app-server.app-v2": base } });
    if (url.pathname === "/v2/things") return Response.json({ page: 0, total: 1,
      data: [{ thingName: "thing1", appServerUrlV2: base }] });
    expect(init?.method).toBe(method);
    bodies.push(init?.body && JSON.parse(String(init.body)));
    paths.push(url);
    return Response.json(result);
  });
  vi.stubGlobal("fetch", fetcher);
  return { paths, bodies, fetcher, output: vi.spyOn(console, "log").mockImplementation(() => {}) };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const page = (row: unknown) => ({ page: 0, total: 1, data: [row] });
it.each([
  ["thing-components", "thing1", "/v1/things/thing1/components", { componentList: [{ id: "device", ver_code: 1 }] }],
  ["thing-details", "thing1", "/v1/things/thing1/details", { model: "DemoSwitch", fwVer: "1.2.3" }],
  ["thing-signal", "thing1", "/v1/things/thing1/rt-info", { signalLevel: 2, rssi: -42 }],
  ["thing-next-event", "thing1", "/v1/things/thing1/next-events", { type: 1, startTime: 300 }],
  ["thing-usage", "thing1", "/v1/things/thing1/usage", { timeUsage: { today: 1 }, energyUsage: {
    current_power: 5, month_energy: 25, today_energy: 8,
  } }],
  ["thing-settings", "thing1", "/v1/things/thing1/settings", { region: "Etc/UTC", timeDiff: 0 }],
  ["thing-events", "thing1", "/v1/things/thing1/events", { events: [{ eventId: "motion", timestamp: 128 }] }, { fetchSize: "20" }],
  ["thing-owner", "thing1", "/v1/things/thing1/owner", { cloudUserName: "example@example.test" }, { isSubThing: "false" }],
  ["thing-users", "thing1", "/v1/things/thing1/users", { margin: 3, userList: [] }, { isSubThing: "false" }],
  ["thing-switch-info", "thing1", "/v2/things/thing1/switch-info",
    { topos: { position: 0, slotNumber: 1, subThingName: "child1" } }],
  ["thing-child-scan", "thing1", "/v1/things/thing1/onboarding/sub-things",
    { scan_status: "finished", child_device_list: [] }],
  ["thing-controlled", "thing1", "/v2/things/thing1/controlled-things-status", { thingNameList: ["thing2"] }],
  ["thing-schedules", "thing1", "/v1/things/thing1/rules", { ruleList: [] }, { startIndex: "0", ruleType: "schedule" }],
  ["thing-away-rules", "thing1", "/v1/things/thing1/rules", { ruleList: [] }, { startIndex: "0", ruleType: "awayMode" }],
  ["thing-timers", "thing1", "/v1/things/thing1/rules", { ruleList: [] }, { startIndex: "0", ruleType: "timer" }],
  ["thing-light-effect-rules", "thing1", "/v1/things/thing1/rules", { ruleList: [] }, { startIndex: "0", ruleType: "dynamicLightEffect" }],
  ["thing-guard-rules", "thing1", "/v1/things/thing1/rules", { ruleList: [] }, { startIndex: "0", ruleType: "guardMode" }],
  ["thing-music-rules", "thing1", "/v1/things/thing1/rules", { ruleList: [] }, { startIndex: "0", ruleType: "musicRhythmMode" }],
  ["room-list", "home1", "/v1/families/home1/rooms", page({ id: "room1", name: "Example" }), { page: "0", pageSize: "20" }],
  ["room-order", "home1", "/v1/families/home1/thing-order", page({ roomId: "room1", thingOrders: ["thing1"] }), { page: "0", pageSize: "20" }],
  ["category-order", "home1", "/v1/families/home1/category-order", { categories: ["outlet"] }],
  ["common-order", "home1", "/v1/families/home1/common-order", { commonOrders: ["thing1"] }],
  ["automation-logs", undefined, "/v1/smarts/logs", page({ id: "log1", smartId: "scene1", code: 0, timestamp: "123" }), { page: "0", pageSize: "20" }],
  ["automation-templates", undefined, "/v1/smarts/templates", page({ name: "Example" }), {
    page: "0", pageSize: "20", lang: "en", dynamicAdaptive: "false",
  }],
] as const)("reads %s from the app endpoint", async (operation, target, path, reply, params = undefined) => {
  const f = fake({ ...reply, secret: "not printed" });
  await appRead(operation, target, { baseUrl: base, json: true });
  expect(f.paths).toHaveLength(1);
  expect(f.paths[0]?.pathname).toBe(path);
  expect(Object.fromEntries(f.paths[0]!.searchParams)).toEqual(params ?? {});
  expect(JSON.parse(f.output.mock.calls[0]![0])).toEqual(reply);
});

it.each([
  ["thing-notifications", "thing1", "/v1/things/thing1/events/push-settings", { eventIds: "motion" },
    { msgPushSettings: [{ eventId: "motion", enabled: true }] }],
  ["thing-supported", "thing1", "/v1/things/thing1/support-info", { typeList: "components" },
    { components: { componentList: [{ id: "device", ver_code: 1 }] } }],
  ["home-next-events", undefined, "/v2/next-events", { familyId: "home1" }, [{ thingName: "thing1" }]],
  ["home-next-event", undefined, "/v2/next-events/latest", { familyId: "home1" },
    { thingName: "thing1", nextEvent: { type: 1 } }],
] as const)("sends validated required query parameters for %s", async (operation, target, path, data, reply) => {
  const f = fake(reply);
  await appRead(operation, target, { baseUrl: base, json: true, data: JSON.stringify(data) });
  expect(f.paths[0]?.pathname).toBe(path);
  expect(Object.fromEntries(f.paths[0]!.searchParams)).toEqual(data);
  expect(JSON.parse(f.output.mock.calls[0]![0])).toEqual(reply);
});

it("reads a named smart schedule type with the exact fixed and caller query fields", async () => {
  const f = fake({ ruleList: [], startIndex: 0, sum: 0 });
  await appRead("thing-smart-schedules", "thing1", { baseUrl: base, json: true, data: '{"subType":"temperature"}' });
  expect(f.paths[0]?.pathname).toBe("/v1/things/thing1/rules");
  expect(Object.fromEntries(f.paths[0]!.searchParams)).toEqual({
    ruleType: "smartControlSchedule", startIndex: "0", subType: "temperature",
  });
});

it("validates the comfort calculation inputs and accepts its numeric result", async () => {
  const f = fake({ humidityComfort: 0, pmv: 0.5, thermalComfort: 1 });
  await appRead("comfort-level", undefined, { baseUrl: base, json: true, data: JSON.stringify({
    dryBulbAirTemperature: 20, meanRadiantTemperature: 20, relativeAirSpeed: 0.1,
    relativeHumidity: 50, metabolicRate: 1.1, clothingInsulation: 0.5,
  }) });
  expect(f.paths[0]?.pathname).toBe("/v1/things/comfortLevel");
  expect(f.paths[0]?.searchParams.get("relativeHumidity")).toBe("50");
});

it("rejects unexpected reply fields and validates requests before signing in", async () => {
  const f = fake({ wrong: "shape" });
  await expect(appRead("thing-details", "../other", { baseUrl: base })).rejects.toThrow("cloud device");
  await expect(appRead("automation-logs", undefined, { baseUrl: base, data: '{"pageSize":0}' })).rejects.toThrow("Invalid query");
  expect(f.fetcher).not.toHaveBeenCalled();
  await expect(appRead("thing-details", "thing1", { baseUrl: base })).rejects.toThrow("unexpected thing-details");
});

it.each([
  ["room-order-set", "home1", undefined, "POST", "/v1/families/home1/rooms/order", { roomIds: ["room1"] }],
  ["room-things-order-set", "home1", "room1", "POST", "/v1/families/home1/rooms/room1/thing-order", { thingOrders: ["thing1"] }],
  ["category-order-set", "home1", undefined, "POST", "/v1/families/home1/category-order", { categories: ["plug"] }],
  ["common-order-set", "home1", undefined, "POST", "/v1/families/home1/common-order", { commonOrders: ["thing1"] }],
  ["thing-events-clear", "thing1", undefined, "DELETE", "/v1/things/thing1/events", undefined],
  ["thing-notifications-set", "thing1", undefined, "POST", "/v1/things/thing1/events/push-settings",
    { msgPushSettings: [{ eventId: "motion", enabled: true }] }],
  ["thing-avatar-set", "thing1", undefined, "PATCH", "/v1/things/thing1/settings", { avatarUrl: "lamp" }],
  ["thing-favorites-set", undefined, undefined, "POST", "/v1/things/common-device", { thingNames: ["thing1"], isCommon: true }],
  ["automation-touch", "scene1", undefined, "POST", "/v1/smarts/scene1/touch", undefined],
  ["automation-logs-clear", undefined, undefined, "DELETE", "/v1/smarts/logs", undefined],
] as const)("guards and routes the app write %s", async (operation, target, room, method, path, body) => {
  const f = fake({}, method);
  const options = { baseUrl: base, json: true, yes: true, room, data: body && JSON.stringify(body) };
  await appWrite(operation, target, { ...options, dryRun: true });
  await expect(appWrite(operation, target, { ...options, readOnly: true })).rejects.toThrow();
  expect(f.fetcher).not.toHaveBeenCalled();
  await appWrite(operation, target, options);
  expect(f.paths.map((value) => value.pathname)).toEqual([path]);
  expect(f.bodies).toEqual([body]);
});

const timer = { enable: false, delay: 60, desired_states: { on: true } };
const schedule = { enable: false, mode: "REPEAT", week_day: 127, s_min: 420, s_type: "NORMAL",
  desired_states: { on: true } };
const away = { enable: false, mode: "REPEAT", week_day: 127, start_min: 480, end_min: 780,
  start_time_type: "NORMAL", end_time_type: "NORMAL" };
it.each([
  ["thing-timer-add", "thing1", undefined, "POST", "/v1/things/thing1/rules/type/timer", timer],
  ["thing-timer-edit", "thing1", "timer1", "PUT", "/v1/things/thing1/rules/timer1/type/timer", timer],
  ["thing-schedule-add", "thing1", undefined, "POST", "/v1/things/thing1/rules/type/schedule", schedule],
  ["thing-schedule-edit", "thing1", "rule1", "PUT", "/v1/things/thing1/rules/rule1/type/schedule", schedule],
  ["thing-away-add", "thing1", undefined, "POST", "/v1/things/thing1/rules/type/awayMode", away],
  ["thing-away-edit", "thing1", "rule1", "PUT", "/v1/things/thing1/rules/rule1/type/awayMode", away],
  ["thing-rules-delete", "thing1", undefined, "POST", "/v1/things/thing1/rules/batchDelete",
    { removeAll: false, ruleIds: ["rule1"], ruleType: "SCHEDULE" }],
  ["thing-favorite-set", "thing1", undefined, "PATCH", "/v2/things/thing1/kasa-settings", { commonDevice: true }],
  ["home-save", undefined, undefined, "PUT", "/v1/families", { id: "home1", name: "Example" }],
  ["thing-unbind", "thing1", undefined, "POST", "/v1/things/thing1/unbind", undefined],
  ["home-delete", "home1", undefined, "DELETE", "/v1/families/home1", undefined],
] as const)("validates and sends the cloud payload for %s", async (operation, target, rule, method, path, data) => {
  const f = fake({}, method);
  const opts = { baseUrl: base, json: true, yes: true, rule, data: data && JSON.stringify(data) };
  await appWrite(operation, target, { ...opts, dryRun: true });
  expect(f.fetcher).not.toHaveBeenCalled();
  await appWrite(operation, target, opts);
  expect(f.paths[0]?.pathname).toBe(path);
  expect(f.bodies).toEqual([data]);
});

it("surfaces a cloud application refusal even when the server returns HTTP 200", async () => {
  fake({ errorCode: 44 }, "POST");
  await expect(appWrite("automation-touch", "scene1", { baseUrl: base, json: true, yes: true }))
    .rejects.toThrow("refused");
});
