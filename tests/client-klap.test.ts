import { createHash, createCipheriv, createDecipheriv } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { devicePost } from "../src/client-local-http.js";

vi.mock("../src/client-local-http.js", async (original) => ({
  ...await original<typeof import("../src/client-local-http.js")>(),
  devicePost: vi.fn(),
}));
import { KasaLan } from "../src/client-lan.js";
import { KlapSession } from "../src/client-klap.js";
import { SetupClient } from "../src/client-tpap.js";

const device = { address: "192.168.10.2", mac: "00:11:22:33:44:55", model: "KS225(US)",
  protocol: "KLAP", port: 80, version: 2 };
const account = { email: "tester@example.test", password: "example-password" };
const seed = Buffer.alloc(16, 109);
const hash = (algorithm: string, ...parts: (Buffer | string)[]) => {
  const digest = createHash(algorithm);
  for (const part of parts) digest.update(part);
  return digest.digest();
};
const hash256 = (...parts: (Buffer | string)[]) => hash("sha256", ...parts);

function relay(credentials = account) {
  const auth = hash256(hash("sha1", credentials.email), hash("sha1", credentials.password));
  let local = Buffer.alloc(0);
  let powered = false;
  const queries: string[] = [];
  const setupRequests: unknown[] = [];
  const mock = vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = Buffer.from(init.body as Uint8Array);
    if (path === "/app/handshake1") {
      local = body;
      return new Response(Uint8Array.from(Buffer.concat([seed, hash256(local, seed, auth)])), {
        headers: { "Set-Cookie": "TP_SESSIONID=fixture-session; Path=/" },
      });
    }
    expect(new Headers(init.headers).get("cookie")).toBe("TP_SESSIONID=fixture-session");
    if (path === "/app/handshake2") {
      expect(body.equals(hash256(seed, local, auth))).toBe(true);
      return new Response("");
    }
    const shared = Buffer.concat([local, seed, auth]);
    const key = hash256("lsk", shared).subarray(0, 16);
    const signing = hash256("ldk", shared).subarray(0, 28);
    const sequence = Buffer.alloc(4);
    sequence.writeInt32BE(Number(new URL(url).searchParams.get("seq")));
    const iv = Buffer.concat([hash256("iv", shared).subarray(0, 12), sequence]);
    expect(body.subarray(0, 32).equals(hash256(signing, sequence, body.subarray(32)))).toBe(true);
    const decipher = createDecipheriv("aes-128-cbc", key, iv);
    const request = JSON.parse(Buffer.concat([decipher.update(body.subarray(32)), decipher.final()]).toString());
    queries.push(request.method);
    if (request.method === "set_device_info") powered = request.params.device_on;
    if (request.method === "set_qs_info") setupRequests.push(request.params);
    const info = request.method === "get_wireless_scan_info"
      ? { ap_list: [{ ssid: "RGVtbyBXaS1GaQ==", key_type: "wpa2_psk" }] }
      : request.method === "get_device_time" ? { time_diff: 0 }
      : { device_on: powered, mac: device.mac, ssid: "RGVtbyBXaS1GaQ==" };
    const cipher = createCipheriv("aes-128-cbc", key, iv);
    const reply = Buffer.concat([cipher.update(JSON.stringify({ error_code: 0, result: info })), cipher.final()]);
    return new Response(Uint8Array.from(Buffer.concat([hash256(signing, sequence, reply), reply])));
  });
  vi.mocked(devicePost).mockImplementation(async (host, path, body, _operation, _timeout, headers) => {
    const response = await mock(`http://${host}${path}`, { body: Uint8Array.from(body), headers });
    return { body: Buffer.from(await response.arrayBuffer()), headers: response.headers };
  });
  return { queries, mock, setupRequests };
}
afterEach(() => vi.mocked(devicePost).mockReset());

describe("KLAP local power and network status", () => {
  it("authenticates the device, reads its network, and changes a fake relay", async () => {
    const fake = relay();
    const local = await KasaLan.connect(device, account);
    expect(await local.read()).toMatchObject({ on: false, network: "Demo Wi-Fi" });
    await local.setPower(true);
    expect(await local.read()).toMatchObject({ on: true });
    expect(fake.queries).toEqual(["get_device_info", "set_device_info", "get_device_info"]);
  });

  it("rejects a failed credential proof before requesting device data", async () => {
    const fake = relay();
    await expect(KasaLan.connect(device, { ...account, password: "incorrect" })).rejects.toThrow("rejected");
    expect(fake.mock).toHaveBeenCalledOnce();
    expect(fake.queries).toEqual([]);
  });

  it("uses the device proof when discovery does not include the KLAP version", async () => {
    const fake = relay();
    const local = await KasaLan.connect({ ...device, version: undefined }, account);
    expect(await local.read()).toMatchObject({ on: false });
    expect(fake.queries).toEqual(["get_device_info"]);
  });

  it.each(["EP25(US)", "KS225(US)"])("uses the factory %s proof and encrypts the join request", async (model) => {
    const fake = relay({ email: "", password: "" });
    const session = await KlapSession.connect({ ...device, model, factory: true }, account, 2500);
    const factory = new SetupClient(session);
    expect(await factory.scan()).toEqual([{ ssid: "Demo Wi-Fi", security: "wpa2_psk" }]);
    await expect(factory.join("Example", "fixture-wifi", account)).resolves.toBe("accepted");
    expect(fake.setupRequests).toMatchObject([{ wireless: {
      ssid: "RXhhbXBsZQ==", key_type: "wpa2_psk",
    } }]);
    expect(fake.queries).toEqual(["get_wireless_scan_info", "get_device_time", "set_qs_info"]);
  });

  it("moves a working switch over its account-bound session", async () => {
    const fake = relay();
    const lan = await KasaLan.connect(device, account);
    await lan.read();
    await expect(lan.moveWiFi("New Wi-Fi", "fixture-wifi", account)).resolves.toBe("accepted");
    expect(fake.queries).toEqual(["get_device_info", "get_device_time", "set_qs_info"]);
  });
});
