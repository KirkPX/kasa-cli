import { constants, createCipheriv, createDecipheriv, publicEncrypt } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { aesLoginParams, AesCipher } from "../src/client-aes.js";
import { KasaLan } from "../src/client-lan.js";
import { devicePost } from "../src/client-local-http.js";

vi.mock("../src/client-local-http.js", async (original) => ({
  ...await original<typeof import("../src/client-local-http.js")>(),
  devicePost: vi.fn(),
}));

const device = { address: "192.168.10.5", port: 80, protocol: "AES", mac: "02:00:00:00:00:05", model: "fixture" };
const account = { email: "tester@example.test", password: "example-password" };
const material = Buffer.from("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "hex");
const accountName = Buffer.from("35196c65cfd2f7f53aed90da4a602685ec1ad53e").toString("base64");
const passV2 = Buffer.from("555da20df20d4172e00f1b73d7c3943802055270").toString("base64");

afterEach(() => vi.mocked(devicePost).mockReset());

it("matches a fixed AES-CBC vector and both login encodings", () => {
  const cipher = new AesCipher(material);
  const value = { method: "get_device_info" };
  const vector = "AoTU/alSJog6QIUAiFg+poqOeIoym5tr6MEsEcHy66o=";
  expect(cipher.encode(value)).toBe(vector);
  expect(cipher.decode(vector)).toEqual(value);
  expect(() => cipher.decode("YQ==")).toThrow("Could not decrypt");
  expect(aesLoginParams(account, 1)).toEqual({ username: accountName, password: "ZXhhbXBsZS1wYXNzd29yZA==" });
  expect(aesLoginParams(account, 2)).toEqual({ username: accountName, password2: passV2 });
});

it.each([1, 2])("uses AES login v%s and reads and controls a simulated device", async (version) => {
  let on = false;
  const methods: string[] = [];
  vi.mocked(devicePost).mockImplementation(async (host, path, raw, _operation, _timeout, headers) => {
    expect(host).toBe("192.168.10.5:80");
    expect(headers.requestByApp).toBe("true");
    const request = JSON.parse(raw.toString());
    if (request.method === "handshake") {
      expect(path).toBe("/app");
      expect(raw.length).toBe(314);
      const key = publicEncrypt({ key: request.params.key, padding: constants.RSA_PKCS1_PADDING }, material);
      return { body: Buffer.from(JSON.stringify({ error_code: 0, result: { key: key.toString("base64") } })),
        headers: new Headers({ "Set-Cookie": "SESSIONID=fake-session; Path=/" }) };
    }
    expect(request.method).toBe("securePassthrough");
    expect(headers.Cookie).toBe("TP_SESSIONID=fake-session");
    const decipher = createDecipheriv("aes-128-cbc", material.subarray(0, 16), material.subarray(16));
    const inner = JSON.parse(Buffer.concat([
      decipher.update(Buffer.from(request.params.request, "base64")), decipher.final(),
    ]).toString());
    methods.push(inner.method);
    let result: unknown;
    if (inner.method === "login_device") {
      expect(path).toBe("/app");
      expect(inner.params).toEqual({ username: accountName,
        ...(version === 2 ? { password2: passV2 } : { password: "ZXhhbXBsZS1wYXNzd29yZA==" }) });
      result = { token: "fake-token" };
    } else {
      expect(path).toBe("/app?token=fake-token");
      if (inner.method === "set_device_info") on = inner.params.device_on;
      if (inner.method === "get_device_info") result = { mac: device.mac, device_on: on };
    }
    const cipher = createCipheriv("aes-128-cbc", material.subarray(0, 16), material.subarray(16));
    const reply = Buffer.concat([cipher.update(JSON.stringify({ error_code: 0, result })), cipher.final()]);
    return { body: Buffer.from(JSON.stringify({ error_code: 0, result: { response: reply.toString("base64") } })),
      headers: new Headers() };
  });
  const session = await KasaLan.connect({ ...device, version }, account);
  expect(await session.read()).toMatchObject({ on: false });
  await session.setPower(true);
  expect(await session.read()).toMatchObject({ on: true });
  expect(methods).toEqual(["login_device", "get_device_info", "set_device_info", "get_device_info"]);
});

it("rejects a malformed handshake before sending a login", async () => {
  vi.mocked(devicePost).mockResolvedValue({ body: Buffer.from('{"error_code":0,"result":{"key":"YQ=="}}'), headers: new Headers() });
  await expect(KasaLan.connect(device, account)).rejects.toThrow("invalid AES handshake key");
  expect(devicePost).toHaveBeenCalledOnce();
});

it("refuses connections with unsupported encryption or another account", async () => {
  await expect(KasaLan.connect({ ...device, tls: true }, account)).rejects.toThrow("unsupported AES connection");
  await expect(KasaLan.connect({ ...device, owner: "different-account" }, account)).rejects.toThrow("belongs to another");
  expect(devicePost).not.toHaveBeenCalled();
});
