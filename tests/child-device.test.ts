import { expect, it, vi } from "vitest";
import { TimeoutError } from "../src/errors.js";
import { SetupClient } from "../src/client-tpap.js";
import { joinLegacyWifi, LegacyCommandError, scanLegacyWifi, verifyChild } from "../src/client-lan.js";

it("checks the complete hub list and sends a SMART method to the verified child", async () => {
  const query = vi.fn()
    .mockResolvedValueOnce({ start_index: 0, sum: 2, child_device_list: [{ device_id: "other" }] })
    .mockResolvedValueOnce({ start_index: 1, sum: 2, child_device_list: [{ device_id: "sensor1" }] })
    .mockResolvedValueOnce({ responseData: { error_code: 0, result: { offset: 2 } } });
  const session = await verifyChild({ query }, "sensor1");
  await expect(session.query("get_temperature_correction")).resolves.toEqual({ offset: 2 });
  expect(query.mock.calls).toEqual([
    ["get_child_device_list", { start_index: 0 }],
    ["get_child_device_list", { start_index: 1 }],
    ["control_child", { device_id: "sensor1", requestData: { method: "get_temperature_correction", params: {} } }],
  ]);
});

it("rejects incomplete hub lists, unknown child IDs and false success from a child", async () => {
  const page = { start_index: 0, sum: 1, child_device_list: [{ device_id: "child" }] };
  const query = vi.fn().mockResolvedValueOnce({ ...page, sum: 2 }).mockResolvedValueOnce({ ...page, start_index: 1 });
  await expect(verifyChild({ query }, "child")).rejects.toThrow("complete child device list");
  query.mockResolvedValueOnce(page);
  await expect(verifyChild({ query }, "wrong")).rejects.toThrow("was not found");
  query.mockResolvedValueOnce(page).mockResolvedValueOnce({ responseData: { error_code: -1 } });
  const session = await verifyChild({ query }, "child");
  await expect(session.query("set_device_info", { device_on: true })).rejects.toThrow("rejected");
});

it("reads setup components without asking the factory plug to join Wi-Fi", async () => {
  const query = vi.fn(async () => ({ component_list: [{ id: "quick_setup", ver_code: 2 }], token: "ignored" }));
  await expect(new SetupClient({ query }).setupCapabilities()).resolves.toEqual([{ id: "quick_setup", ver_code: 2 }]);
  expect(query.mock.calls).toEqual([["qs_component_nego"]]);
});

it("reads the legacy Wi-Fi scan and uses the alternate module only for an unsupported request", async () => {
  const networks = [{ ssid: "Fixture", key_type: 3, rssi: -34 }];
  const query = vi.fn().mockRejectedValueOnce(new LegacyCommandError(-2, "get_scaninfo"))
    .mockResolvedValueOnce({ ap_list: networks });
  await expect(scanLegacyWifi(query)).resolves.toEqual({ module: "smartlife.iot.common.softaponboarding", networks });
  expect(query.mock.calls).toEqual(["netif", "smartlife.iot.common.softaponboarding"].map((module) =>
    ["get_scaninfo", undefined, { module, method: "get_scaninfo", params: { refresh: 1 } }]));
  query.mockResolvedValueOnce({ bad: "shape" });
  await expect(scanLegacyWifi(query)).rejects.toThrow("invalid Wi-Fi scan");
  expect(query).toHaveBeenCalledTimes(3);
});

it.each(["netif", "smartlife.iot.common.softaponboarding"])("sends one Wi-Fi write through %s", async (module) => {
  const query = vi.fn();
  if (module !== "netif") query.mockRejectedValueOnce(new LegacyCommandError(-2, "get_scaninfo"));
  query.mockResolvedValueOnce({ ap_list: [] }).mockResolvedValueOnce({});
  await expect(joinLegacyWifi(query, "Example", "fake-password")).resolves.toBe("accepted");
  expect(query.mock.calls.filter(([method]) => method === "set_stainfo")).toEqual([
    ["set_stainfo", undefined, { module, method: "set_stainfo", params: { ssid: "Example", password: "fake-password", key_type: 3 } }],
  ]);
});

it("reports an unconfirmed legacy Wi-Fi move without retrying the write", async () => {
  const query = vi.fn().mockResolvedValueOnce({ ap_list: [] })
    .mockRejectedValueOnce(new TimeoutError({ operation: "Wi-Fi move", timeoutMs: 1 }));
  await expect(joinLegacyWifi(query, "Example", "fake-password")).resolves.toBe("unconfirmed");
  expect(query).toHaveBeenCalledTimes(2);
});
