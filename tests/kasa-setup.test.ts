import { createHash, createHmac, hkdfSync, pbkdf2Sync } from "node:crypto";
import { EventEmitter } from "node:events";
import { p256 } from "@noble/curves/p256";
import { afterEach, describe, expect, it, vi } from "vitest";
import { devicePost } from "../src/client-local-http.js";

vi.mock("../src/client-local-http.js", async (original) => ({
  ...await original<typeof import("../src/client-local-http.js")>(),
  devicePost: vi.fn(),
}));

const mac = "001122334455";
const host = "192.168.0.1";
const discovery = vi.hoisted(() => ({ factory: true, mac: "00:11:22:33:44:55" }));
vi.mock("node:dgram", () => ({
  createSocket() {
    return new class extends EventEmitter {
      close() {}
      bind(_port: number, _host: string, ready: () => void) { ready(); }
      send() {
        queueMicrotask(() => this.emit("message", Buffer.concat([Buffer.alloc(16),
          Buffer.from(JSON.stringify({ error_code: 0, result: {
            device_type: "SMART.KASAPLUG", device_model: "EP25(US)",
            factory_default: discovery.factory, mac: discovery.mac,
            mgt_encrypt_schm: { encrypt_type: "TPAP", http_port: 80 },
            tpap: { tls: 0, dac: 0, pake: [0], port: 80 },
          } }))]), { address: "192.168.0.1", port: 20002 }));
      }
    }();
  },
}));

import { SetupClient } from "../src/client-tpap.js";
import { factoryPasscode, TpapCipher } from "../src/tpap-crypto.js";
import { withSetupWifi, type Wifi } from "../src/setup-wifi.js";

function fakePlug() {
  const point = p256.ProjectivePoint;
  const m = point.fromHex("02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f");
  const n = point.fromHex("03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49");
  const encode = (v: InstanceType<typeof point>) => Buffer.from(v.toRawBytes(false));
  const asInt = (v: Buffer) => BigInt(`0x${v.toString("hex")}`) % p256.CURVE.n;
  const random = Buffer.alloc(32, 8);
  const salt = Buffer.alloc(32, 9);
  const iterations = 200;
  const derived = pbkdf2Sync(factoryPasscode(mac), salt, iterations, 80, "sha256");
  const w0 = asInt(derived.subarray(0, 40));
  const w1 = asInt(derived.subarray(40));
  const y = 4742n;
  const device = point.BASE.multiply(y).add(n.multiply(w0));
  const requests: string[] = [];
  let clientRandom = Buffer.alloc(0);
  let cipher: TpapCipher;
  let write: unknown;
  let corrupt = false;

  const fetcher = vi.fn(async (_url: string, opts: RequestInit) => {
    const raw = Buffer.from(opts.body as Uint8Array);
    const response = (result: object) => Response.json({ error_code: 0, result });
    if (raw[0] === 123) {
      const { params } = JSON.parse(raw.toString());
      requests.push(params.sub_method);
      if (params.sub_method === "pake_register") {
        expect(params.passcode_type).toBe("default_userpw");
        expect(JSON.stringify(params)).not.toContain("@");
        clientRandom = Buffer.from(params.user_random, "base64");
        return response({
          cipher_suites: 1, encryption: "aes_128_ccm", iterations,
          dev_random: random.toString("base64"), dev_salt: salt.toString("base64"),
          dev_share: encode(device).toString("base64"),
        });
      }
      const client = point.fromHex(Buffer.from(params.user_share, "base64"));
      const maskRemoved = client.subtract(m.multiply(w0));
      const context = createHash("sha256").update("PAKE V1").update(clientRandom).update(random).digest();
      const fields = [
        context, Buffer.alloc(0), Buffer.alloc(0), encode(m), encode(n), encode(client), encode(device),
        encode(maskRemoved.multiply(y)), encode(point.BASE.multiply(w1).multiply(y)),
        Buffer.from(w0.toString(16).padStart(64, "0"), "hex"),
      ];
      const digest = createHash("sha256");
      for (const field of fields) {
        const length = Buffer.alloc(8);
        length.writeBigUInt64LE(BigInt(field.length));
        digest.update(length).update(field);
      }
      const transcript = digest.digest();
      const keys = Buffer.from(hkdfSync("sha256", transcript, "", "ConfirmationKeys", 64));
      const expected = createHmac("sha256", keys.subarray(0, 32)).update(encode(device)).digest("base64");
      expect(params.user_confirm).toBe(expected);
      const proof = createHmac("sha256", keys.subarray(32)).update(encode(client)).digest("base64");
      cipher = new TpapCipher(Buffer.from(hkdfSync("sha256", transcript, "", "SharedKey", 32)));
      return response({ dev_confirm: corrupt ? "AAAA" : proof, stok: "fake-session", start_seq: 100 });
    }
    const seq = raw.readUInt32BE(0);
    const { method, params } = JSON.parse(cipher.decode(raw, seq).toString());
    requests.push(method);
    if (method === "set_qs_info") write = params;
    const result = method === "get_wireless_scan_info"
      ? { ap_list: [{ ssid: Buffer.from("Demo Wi-Fi").toString("base64"), key_type: "wpa2_psk" }] }
      : { time_diff: 0 };
    return new Response(Uint8Array.from(cipher.encode(seq, Buffer.from(JSON.stringify({ error_code: 0, result })))));
  });
  vi.mocked(devicePost).mockImplementation(async (host, path, body, _operation, _timeout, headers) => {
    const response = await fetcher(`http://${host}${path}`, { body: Uint8Array.from(body), headers });
    return { body: Buffer.from(await response.arrayBuffer()), headers: response.headers };
  });
  return { requests, fetcher, corrupt: () => { corrupt = true; }, write: () => write };
}

afterEach(() => {
  discovery.factory = true;
  discovery.mac = "00:11:22:33:44:55";
  vi.mocked(devicePost).mockReset();
});

describe("factory EP25", () => {
  it("establishes TPAP and reads Wi-Fi without account credentials", async () => {
    const fake = fakePlug();
    const dev = await SetupClient.connect({ host, mac });
    expect(await dev.scan()).toEqual([{ ssid: "Demo Wi-Fi", security: "wpa2_psk" }]);
    expect(fake.requests).toEqual(["pake_register", "pake_share", "get_wireless_scan_info"]);
  });

  it("sends the Wi-Fi and account data only inside the encrypted setup request", async () => {
    const fake = fakePlug();
    const dev = await SetupClient.connect({ host, mac });
    expect(await dev.join("Demo Wi-Fi", "wifi-example", {
      email: "person@example.test", password: "account-example",
    })).toBe("accepted");
    expect(fake.write()).toEqual({
      wireless: { ssid: "RGVtbyBXaS1GaQ==", password: "d2lmaS1leGFtcGxl", key_type: "wpa2_psk" },
      account: { username: "cGVyc29uQGV4YW1wbGUudGVzdA==", password: "YWNjb3VudC1leGFtcGxl" },
      time: { time_diff: 0 },
    });
    expect(fake.requests).toEqual(["pake_register", "pake_share", "get_device_time", "set_qs_info"]);
  });

  it("does not send a Wi-Fi write after cancellation", async () => {
    const fake = fakePlug();
    const dev = await SetupClient.connect({ host, mac });
    const signal = AbortSignal.abort();
    await expect(dev.join("Demo Wi-Fi", "wifi-example",
      { email: "person@example.test", password: "account-example" }, signal)).rejects.toThrow("Cancelled.");
    expect(fake.requests).toEqual(["pake_register", "pake_share"]);
  });

  it("refuses a different plug or a plug out of setup mode before authenticating", async () => {
    const fake = fakePlug();
    discovery.mac = "00:00:00:00:00:00";
    await expect(SetupClient.connect({ host, mac })).rejects.toThrow("different plug");
    discovery.factory = false;
    await expect(SetupClient.connect({ host, mac })).rejects.toThrow("factory EP25 or KS225");
    expect(fake.fetcher).not.toHaveBeenCalled();
  });

  it("refuses a failed device confirmation", async () => {
    const fake = fakePlug();
    fake.corrupt();
    await expect(SetupClient.connect({ host, mac })).rejects.toThrow("password check");
  });
});

describe("automatic Wi-Fi switching", () => {
  it("waits for the setup network, runs the operation, and restores Wi-Fi after a failure", async () => {
    let ssid = "Regular network";
    let tries = 0;
    const wifi: Wifi = {
      current: async () => ({ ssid, profile: ssid }),
      join: async (destination) => { if (++tries === 2) ssid = destination; },
      restore: vi.fn(async (previous) => { ssid = previous.ssid; }),
      ready: () => true,
      dispose: vi.fn(async () => {}),
    };
    const note = vi.fn();
    const operation = vi.fn(async () => {
      expect(ssid).toBe("TP-LINK_Smart Plug_4455");
      throw new Error("plug disconnected");
    });
    await expect(withSetupWifi(mac, host, 5, note, operation, {
      open: async () => wifi, hasAddress: () => true, wait: vi.fn(async () => undefined),
    })).rejects.toThrow("plug disconnected");
    expect(tries).toBe(2);
    expect(note).toHaveBeenCalledWith(expect.stringContaining("button"));
    expect(wifi.restore).toHaveBeenCalledWith({ ssid: "Regular network", profile: "Regular network" });
    expect(wifi.dispose).toHaveBeenCalledOnce();
  });
});

describe("return to the original Wi-Fi", () => {
  function wifiRecovery(returns: boolean) {
    let now = 0;
    let ssid: string | undefined = "Example home";
    const restoredAt: number[] = [];
    const dispose = vi.fn(async () => {});
    const wifi: Wifi = {
      current: async () => ssid ? { ssid, profile: ssid } : undefined,
      join: async (name) => { ssid = name; },
      restore: async () => {
        restoredAt.push(now);
        if (returns && restoredAt.length === 2) ssid = "Example home";
      },
      ready: () => ssid === "Example home" && now >= 20_000,
      dispose,
    };
    const result = withSetupWifi("001122334455", "192.168.0.1", 5, () => {}, async () => {
      ssid = undefined;
      return "joined";
    }, {
      open: async () => wifi,
      now: () => now,
      hasAddress: () => true,
      wait: async (ms) => { now += ms; },
    });
    return { result, restoredAt, dispose, elapsed: () => now };
  }

  it("retries association when needed, then waits for DHCP without rejoining again", async () => {
    const recovery = wifiRecovery(true);
    await expect(recovery.result).resolves.toBe("joined");
    expect(recovery.restoredAt).toEqual([1000, 9000]);
    expect(recovery.elapsed()).toBe(20_000);
    expect(recovery.dispose).toHaveBeenCalledOnce();
  });

  it("returns a recovery failure only after giving Wi-Fi 45 seconds", async () => {
    const recovery = wifiRecovery(false);
    await expect(recovery.result).rejects.toThrow("within 45 seconds");
    expect(recovery.elapsed()).toBe(46_000);
    expect(recovery.restoredAt).toEqual([1000, 9000, 17_000, 25_000, 33_000, 41_000]);
    expect(recovery.dispose).toHaveBeenCalledOnce();
  });
});
