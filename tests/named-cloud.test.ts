import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { automationsCommand } from "../src/cli/commands/automations.js";
import { cloudCommand } from "../src/cli/commands/cloud.js";
import { firmwareCommand } from "../src/cli/commands/firmware.js";
import { schedulesCommand } from "../src/cli/commands/schedules.js";
import { sharingCommand } from "../src/cli/commands/sharing.js";

const baseUrl = "http://127.0.0.1:9";
const opts = { baseUrl, json: true };
const device = { deviceId: "device-a", deviceMac: "020000000005", deviceModel: "Plug", alias: "Desk lamp",
  deviceType: "IOT.SMARTPLUGSWITCH", status: 1, fwId: "fw-a", hwId: "hw-a", oemId: "oem-a", fwVer: "1.0.0" };
const signed = (result: unknown) => Response.json({ error_code: 0, result });
const terminalFlag = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");

function fake(handler: (url: URL, init: RequestInit) => Response) {
  const transport = vi.fn(async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    if (url.pathname === "/api/v2/account/getAccountStatusAndUrl") return signed({ appServerUrl: baseUrl });
    if (url.pathname === "/api/v2/account/login") return signed({ token: "fake-session" });
    if (url.pathname === "/api/v2/account/getAccountInfo") return signed({});
    if (url.pathname === "/api/v2/common/getAppServiceUrl") {
      return signed({ serviceUrls: { "nbu.iot-app-server.app-v2": baseUrl } });
    }
    return handler(url, init);
  });
  vi.stubGlobal("fetch", transport);
  return transport;
}

beforeEach(() => {
  vi.stubEnv("KASA_EMAIL", "tester@example.test");
  vi.stubEnv("KASA_PASSWORD", "fake-password");
  vi.stubEnv("KASA_CLOUD_ACCESS_KEY", "fake-access");
  vi.stubEnv("KASA_CLOUD_SIGNING_KEY", "fake-signing");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (terminalFlag) Object.defineProperty(process.stdout, "isTTY", terminalFlag);
  else Reflect.deleteProperty(process.stdout, "isTTY");
});

function terminalOutput() {
  Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true });
  return vi.spyOn(console, "log").mockImplementation(() => {});
}

it.each(["legacy", "paged"])("lists the %s cloud catalog in readable rows", async (view) => {
  const log = terminalOutput();
  fake((url, init) => {
    expect(init.method).toBe("POST");
    expect(url.searchParams.get("token")).toBe("fake-session");
    if (view === "legacy") {
      expect(url.pathname).toBe("/");
      expect(JSON.parse(String(init.body))).toEqual({ method: "getDeviceList", params: {} });
      return signed({ deviceList: [device] });
    }
    expect(url.pathname).toBe("/api/v2/common/getDeviceListByPage");
    expect(JSON.parse(String(init.body))).toEqual({ index: 5, limit: 10 });
    return signed({ currentIndex: 5, totalNum: 6, deviceList: [device] });
  });
  await cloudCommand({ baseUrl, ...(view === "legacy" ? { legacy: true } : { index: 5, limit: 10 }) });
  expect(log).toHaveBeenCalledWith(expect.stringMatching(/online +Desk lamp/));
});

it("shows only manual scenes and refuses to delete an automation as a scene", async () => {
  const log = terminalOutput();
  const transport = fake((url, init) => {
    expect(url.pathname).toBe("/v1/smarts");
    expect(init.method).toBe("GET");
    return Response.json({ page: 0, total: 2, data: [
      { id: "manual", name: "Movie Night", enabled: true, triggerSetting: { isManual: true } },
      { id: "timed", name: "Morning lights", enabled: true, triggerSetting: { isManual: false } },
    ] });
  });
  await automationsCommand("list", undefined, { baseUrl, scenesOnly: true });
  expect(log).toHaveBeenCalledExactlyOnceWith("Movie Night (manual)  scene");
  await expect(automationsCommand("delete", "timed", { ...opts, scenesOnly: true, yes: true }))
    .rejects.toThrow("That ID is an automation");
  expect(transport.mock.calls.every(([url, init]) => init.method !== "DELETE" && !url.endsWith("/exec"))).toBe(true);
});

it("prints cloud schedule time and state, and deletes just the named rule", async () => {
  const log = terminalOutput();
  const transport = fake((url, init) => {
    if (init.method === "GET") {
      expect(url.pathname).toBe("/v1/things/device-a/rules");
      expect(url.searchParams.get("ruleType")).toBe("schedule");
      return Response.json({ ruleList: [{ id: "rule-a", enable: true, s_min: 420, desired_states: { on: true } }] });
    }
    expect(url.pathname).toBe("/v1/things/device-a/rules/batchDelete");
    expect(JSON.parse(String(init.body))).toEqual({ removeAll: false, ruleIds: ["rule-a"], ruleType: "SCHEDULE" });
    return new Response(null, { status: 204 });
  });
  await schedulesCommand("list", "device-a", undefined, { baseUrl });
  expect(log).toHaveBeenCalledWith("(rule-a)  enabled  07:00  turn on");
  transport.mockClear();
  await schedulesCommand("delete", "device-a", "rule-a", { ...opts, dryRun: true });
  await expect(schedulesCommand("delete", "device-a", "rule-a", { ...opts, readOnly: true })).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  await schedulesCommand("delete", "device-a", "rule-a", { ...opts, yes: true });
});

it("edits the named temperature schedule and reports a conflict", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const form = { schedule_mode: "fixture", rule_list: [{ start_min: 0, end_min: 1440, desired_states: { target_temp: 20 } }] };
  fake((url, init) => {
    if (url.pathname === "/v2/things") return Response.json({ page: 0, total: 1, data: [
      { thingName: "device-a", appServerUrlV2: baseUrl },
    ] });
    expect(url.pathname).toBe("/v1/things/device-a/rules/single_day%3Amonday/type/smartControlSchedule");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({ ...form, id: "single_day:monday" });
    return Response.json({ conflict_id: "another-rule" });
  });
  await expect(schedulesCommand("smart-edit", "device-a", "single_day:monday", { ...opts, yes: true, data: JSON.stringify(form) }))
    .rejects.toThrow("conflict with an existing schedule");
});

it("lists a thermostat schedule from its nested app response", async () => {
  const log = terminalOutput();
  fake((url, init) => {
    if (url.pathname === "/v2/things") return Response.json({ page: 0, total: 1, data: [
      { thingName: "device-a", appServerUrlV2: baseUrl },
    ] });
    expect(url.pathname).toBe("/v1/things/device-a/rules");
    expect(url.searchParams.get("ruleType")).toBe("smartControlSchedule");
    expect(url.searchParams.get("subType")).toBe("fixture");
    expect(init.method).toBe("GET");
    return Response.json({ rule_list: [{
      schedule_mode: "single_day", schedule_list: [{ id: "single_day:monday", rule_list: [
        { start_min: 420, end_min: 600, desired_states: { target_temp_float: 205, temp_unit: "celsius" } },
      ] }],
    }] });
  });
  await schedulesCommand("smart-list", "device-a", undefined, { baseUrl, data: '{"subType":"fixture"}' });
  expect(log).toHaveBeenCalledExactlyOnceWith("single_day:monday  single_day\n  07:00 to 10:00  20.5 °C");
});

it.each([
  { legacy: false, versions: false, path: "/api/v2/common/getIntlFwList" },
  { legacy: false, versions: true, path: "/api/v2/common/getIntlFwVersions" },
  { legacy: true, versions: false, path: "/", method: "getSecureFwList" },
  { legacy: true, versions: true, path: "/", method: "getIntlFwVersions" },
])("reads firmware releases and prints version, title and date ($path, $versions)", async (variant) => {
  const log = terminalOutput();
  fake((url, init) => {
    if (url.pathname === "/api/v2/common/getDeviceList") return signed({ deviceList: [device] });
    expect(url.pathname).toBe(variant.path);
    const body = JSON.parse(String(init.body));
    if (variant.method) expect(body.method).toBe(variant.method);
    expect(body.params ?? body).toEqual({ deviceId: "device-a", fwId: "fw-a", hwId: "hw-a", oemId: "oem-a",
      locale: "en_US", [variant.legacy && !variant.versions ? "currentFwVer" : "devFwCurrentVer"]: "1.0.0" });
    return signed({ [variant.legacy && variant.versions ? "fwVersions" : "fwList"]:
      [{ fwVer: "1.0.1", fwTitle: "Updates", fwReleaseDate: "2026-01-02", fwUrl: "https://example.invalid/private" }] });
  });
  await firmwareCommand("releases", "Desk lamp", { baseUrl, ...variant });
  expect(log).toHaveBeenCalledExactlyOnceWith("1.0.1  Updates  2026-01-02");
});

it("leaves a received share with the account identity and the correct hub membership", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const transport = fake((url, init) => {
    if (url.pathname === "/v1/things/share") {
      expect(url.searchParams.get("shareRole")).toBe("sharer");
      return Response.json({ page: 0, total: 1, data: [{ shareId: "received", thingName: "device-a", isSubThing: true }] });
    }
    expect(url.pathname).toBe("/v1/things/user-role");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(String(init.body))).toEqual({
      userAccount: "tester@example.test", things: [{ thingName: "device-a", isSubThing: true }],
    });
    return new Response(null, { status: 204 });
  });
  await sharingCommand("leave", "received", undefined, { ...opts, dryRun: true });
  await expect(sharingCommand("leave", "received", undefined, { ...opts, readOnly: true })).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  await sharingCommand("leave", "received", undefined, { ...opts, yes: true });
});
