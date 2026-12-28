import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CloudClient } from "../src/client-cloud.js";

const base = "http://127.0.0.1:9";
const email = "tester@example.test";
const password = "example-password";

afterEach(() => vi.unstubAllGlobals());

describe("Kasa cloud protocol", () => {
  it("signs the request body and lists cloud status with one login", async () => {
    const paths: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init: RequestInit) => {
      const url = new URL(input);
      const content = init.body as string;
      const headers = new Headers(init.headers);
      const signature = headers.get("X-Authorization") ?? "";
      const match = /^Timestamp=(\d+), Nonce=([^,]+), AccessKey=fixture, Signature=([a-f0-9]+)$/.exec(signature);
      expect(match).toBeTruthy();
      const md5 = createHash("md5").update(content).digest("base64");
      const signatureExpected = createHmac("sha1", "test-fixture").update(
        [md5, match?.[1], match?.[2], url.pathname].join("\n"),
      ).digest("hex");
      expect(headers.get("Content-MD5")).toBe(md5);
      expect(match?.[3]).toBe(signatureExpected);
      paths.push(url.pathname);
      let result;
      switch (url.pathname.split("/").at(-1)) {
        case "getAccountStatusAndUrl":
          result = { appServerUrl: base };
          expect(content).not.toContain(password);
          break;
        case "login":
          expect(JSON.parse(content)).toMatchObject({ cloudUserName: email, cloudPassword: password });
          result = { token: "test-only-session" };
          break;
        default:
          expect(url.searchParams.get("token")).toBe("test-only-session");
          result = { deviceList: [
            { deviceModel: "EP25(US)", deviceMac: "001122334455", deviceType: "IOT.SMARTPLUGSWITCH", deviceName: "Demo", status: 1 },
            { deviceModel: "EP25(US)", deviceMac: "001122334466", status: 0 },
          ] };
      }
      return Response.json({ error_code: 0, result });
    }));
    const client = new CloudClient({ baseUrl: base }, { access: "fixture", signing: "test-fixture" });
    expect(await client.devices({ email, password })).toMatchObject([
      { name: "Demo", status: "online" }, { name: "EP25(US)", status: "offline" },
    ]);
    expect(paths).toEqual([
      "/api/v2/account/getAccountStatusAndUrl", "/api/v2/account/login", "/api/v2/common/getDeviceList",
    ]);
  });

  it("uses the app's status when the older list reports the wrong status", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init: RequestInit) => {
      const url = new URL(input);
      const signed = (result: unknown) => Response.json({ error_code: 0, result });
      const catalog = {
        deviceModel: "EP25(US)", deviceType: "SMART.KASAPLUG", status: 0, deviceMac: "001122334455",
      };
      if (url.pathname.endsWith("getAccountStatusAndUrl")) return signed({ appServerUrl: base });
      if (url.pathname.endsWith("/login")) return signed({ token: "fixture" });
      if (url.pathname.endsWith("getDeviceList")) return signed({ deviceList: [
        { ...catalog, deviceId: "first" }, { ...catalog, deviceId: "missing", deviceMac: "001122334466" },
      ] });
      if (url.pathname.endsWith("getAppServiceUrl")) return signed({ serviceUrls: { "nbu.iot-app-server.app-v2": base } });
      expect(url.pathname).toBe("/v2/things");
      expect(new Headers(init.headers).get("Authorization")).toBe("ut|fixture");
      return Response.json({ page: 0, total: 1, data: [{ thingName: "first", status: 1 }] });
    }));
    const client = new CloudClient({ baseUrl: base }, { access: "fixture", signing: "test-fixture" });
    expect(await client.devices({ email, password })).toMatchObject([{ status: "online" }, { status: "unknown" }]);
  });

  it("stops when TP-Link discovery names a different service", async () => {
    const request = vi.fn(async () => Response.json({
      error_code: 0, result: { appServerUrl: "https://example.invalid" },
    }));
    vi.stubGlobal("fetch", request);
    const client = new CloudClient({ baseUrl: base }, { access: "fixture", signing: "test-fixture" });
    await expect(client.login({ email, password })).rejects.toThrow("cloud address is invalid");
    expect(request).toHaveBeenCalledOnce();
  });

  it("signs in when the refresh token has expired, with the same terminal identity", async () => {
    const trace: string[] = [];
    let record: string | null = null;
    let terminal: string | null = null;
    const makeClient = () => new CloudClient({
      baseUrl: base, sessions: { read: () => record, save: (value) => { record = value; } },
    }, { access: "cache-test", signing: "test-fixture" });
    let generation = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      trace.push(url.pathname);
      const signed = (result: unknown, error_code = 0) => Response.json({ error_code, result });
      if (url.pathname.endsWith("getAccountStatusAndUrl")) return signed({ appServerUrl: base });
      if (url.pathname.endsWith("/getAccountInfo")) {
        return url.searchParams.get("token") === "access-1" ? signed(undefined, -20651) : signed({});
      }
      if (url.pathname === "/") return signed(undefined, -20655);
      expect(url.pathname).toBe("/api/v2/account/login");
      expect(JSON.parse(String(init.body))).toMatchObject({ refreshTokenNeeded: true });
      const clientId = url.searchParams.get("termID");
      if (terminal === null) terminal = clientId;
      else expect(clientId).toBe(terminal);
      generation++;
      return signed({ token: `access-${generation}`, refreshToken: `refresh-${generation}` });
    }));
    expect((await makeClient().login({ email, password })).token).toBe("access-1");
    trace.length = 0;
    expect((await makeClient().verifyAccount({ email, password })).token).toBe("access-2");
    expect(trace).toEqual([
      "/api/v2/account/getAccountInfo",
      "/",
      "/api/v2/account/getAccountStatusAndUrl",
      "/api/v2/account/login",
      "/api/v2/account/getAccountInfo",
    ]);
    expect(record).toContain("refresh-2");
  });

  it("does not use another account's saved token or terminal identity", async () => {
    const trace: { path: string; token: string | null; terminal: string | null }[] = [];
    let record: string | null = null;
    const makeClient = () => new CloudClient({
      baseUrl: base, sessions: { read: () => record, save: (value) => { record = value; } },
    }, { access: "cache-test", signing: "test-fixture" });
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input);
      trace.push({ path: url.pathname, token: url.searchParams.get("token"), terminal: url.searchParams.get("termID") });
      return Response.json({ error_code: 0, result: url.pathname.endsWith("getAccountStatusAndUrl")
        ? { appServerUrl: base } : { token: "fixture-token" } });
    }));
    await makeClient().login({ email, password });
    await makeClient().login({ email: "another@example.test", password });
    expect(trace.map(({ path }) => path)).toEqual([
      "/api/v2/account/getAccountStatusAndUrl", "/api/v2/account/login",
      "/api/v2/account/getAccountStatusAndUrl", "/api/v2/account/login",
    ]);
    expect(trace.every(({ token }) => token === null)).toBe(true);
    expect(trace[1]?.terminal).not.toBe(trace[3]?.terminal);
  });

  it("refreshes before using an access token whose supplied expiry has passed", async () => {
    let record: string | null = null;
    const sessions = { read: () => record, save: (value: string) => { record = value; } };
    const makeClient = () => new CloudClient({ baseUrl: base, sessions }, { access: "fixture", signing: "secret" });
    const trace: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input);
      trace.push(url.pathname);
      const result = url.pathname.endsWith("/getAccountStatusAndUrl") ? { appServerUrl: base }
        : url.pathname === "/" ? { token: "access-after-refresh", expiresIn: 3600 }
        : { token: "access-expired", expiresIn: 0, refreshToken: "refresh-ok", refreshExpiresIn: 3600 };
      return Response.json({ error_code: 0, result });
    }));
    await makeClient().login({ email, password });
    trace.length = 0;
    expect((await makeClient().login({ email, password })).token).toBe("access-after-refresh");
    expect(trace).toEqual(["/"]);
    expect(JSON.parse(record!).expiresAt).toBeGreaterThan(Date.now());
  });

  it.each([false, true])("refreshes and retries one 401 on the app gateway (repeated 401 is %s)", async (rejectAgain) => {
    const calls: string[] = [];
    let responseCount = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
      const url = new URL(input);
      const signed = (result: unknown) => Response.json({ error_code: 0, result });
      if (url.pathname.endsWith("/getAccountStatusAndUrl")) return signed({ appServerUrl: base });
      if (url.pathname.endsWith("/login")) {
        calls.push("sign-in");
        return signed({ token: "first-access", refreshToken: "fixture-refresh" });
      }
      if (url.pathname.endsWith("/getAppServiceUrl")) return signed({ serviceUrls: { "nbu.iot-app-server.app-v2": base } });
      if (url.pathname === "/") {
        calls.push("refresh");
        return signed({ token: "new-access" });
      }
      calls.push(new Headers(init.headers).get("Authorization")!);
      responseCount++;
      return responseCount === 1 || rejectAgain ? new Response(null, { status: 401 }) : Response.json({ ok: true });
    }));
    const client = new CloudClient({ baseUrl: base }, { access: "fixture", signing: "secret" });
    const app = await client.appService(await client.login({ email, password }));
    const result = app.request("/v1/smarts", { method: "PUT", body: { name: "fixture" } });
    if (rejectAgain) await expect(result).rejects.toMatchObject({ status: 401 });
    else await expect(result).resolves.toMatchObject({ data: { ok: true } });
    expect(calls).toEqual(["sign-in", "ut|first-access", "refresh", "ut|new-access"]);
  });

  it("honours the gateway Retry-After and never signs in again to handle 429", async () => {
    const retries = vi.fn();
    const requests: number[] = [];
    let logins = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input);
      const signed = (result: unknown) => Response.json({ error_code: 0, result });
      if (url.pathname.endsWith("/getAccountStatusAndUrl")) return signed({ appServerUrl: base });
      if (url.pathname.endsWith("/login")) {
        logins++;
        return signed({ token: "first-access", refreshToken: "fixture-refresh" });
      }
      if (url.pathname.endsWith("/getAppServiceUrl")) return signed({ serviceUrls: { "nbu.iot-app-server.app-v2": base } });
      expect(url.pathname).toBe("/v1/smarts");
      requests.push(Date.now());
      return requests.length === 1 ? new Response(null, { status: 429, headers: { "Retry-After": "1" } })
        : Response.json({ ok: true });
    }));
    const client = new CloudClient({ baseUrl: base, onRetry: retries }, { access: "fixture", signing: "secret" });
    const app = await client.appService(await client.login({ email, password }));
    await expect(app.request("/v1/smarts")).resolves.toMatchObject({ data: { ok: true } });
    expect(requests[1]! - requests[0]!).toBeGreaterThanOrEqual(1000);
    expect(retries).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 429, delayMs: 1000 }));
    expect(logins).toBe(1);
  });

  it("retrieves the account device list once more after a rejected access token", async () => {
    const trace: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input);
      const signed = (result: unknown, error_code = 0) => Response.json({ error_code, result });
      if (url.pathname.endsWith("/getAccountStatusAndUrl")) return signed({ appServerUrl: base });
      if (url.pathname.endsWith("/login")) {
        trace.push("sign-in");
        return signed({ token: "first-access", refreshToken: "fixture-refresh" });
      }
      if (url.pathname === "/") {
        trace.push("refresh");
        return signed({ token: "fresh-access" });
      }
      expect(url.pathname).toBe("/api/v2/common/getDeviceList");
      const token = url.searchParams.get("token");
      trace.push(token!);
      return token === "first-access" ? signed(undefined, -20651) : signed({ deviceList: [] });
    }));
    const client = new CloudClient({ baseUrl: base }, { access: "fixture", signing: "secret" });
    await expect(client.devices({ email, password })).resolves.toEqual([]);
    expect(trace).toEqual(["sign-in", "first-access", "refresh", "fresh-access"]);
  });

  it("reports the sign-in Retry-After without repeating a password sign-in", async () => {
    let logins = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/getAccountStatusAndUrl")) {
        return Response.json({ error_code: 0, result: { appServerUrl: base } });
      }
      expect(url.pathname).toBe("/api/v2/account/login");
      logins++;
      return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
    }));
    const client = new CloudClient({ baseUrl: base }, { access: "fixture", signing: "secret" });
    await expect(client.login({ email, password })).rejects.toThrow("Try again in 120 seconds");
    expect(logins).toBe(1);
  });

  it("trusts a non-expired saved session without probing getAccountInfo and still refreshes once on rejection", async () => {
    let record: string | null = null;
    const sessions = { read: () => record, save: (value: string) => { record = value; } };
    const makeClient = () => new CloudClient({ baseUrl: base, sessions }, { access: "fixture", signing: "secret" });
    const trace: string[] = [];
    let rejectFirst = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input);
      trace.push(url.pathname);
      const signed = (result: unknown, error_code = 0) => Response.json({ error_code, result });
      if (url.pathname.endsWith("/getAccountStatusAndUrl")) return signed({ appServerUrl: base });
      if (url.pathname.endsWith("/login")) {
        return signed({ token: "access-1", expiresIn: 3600, refreshToken: "refresh-1", refreshExpiresIn: 7200 });
      }
      if (url.pathname === "/") {
        return signed({ token: "access-2", expiresIn: 3600, refreshToken: "refresh-2", refreshExpiresIn: 7200 });
      }
      if (url.pathname.endsWith("/getDeviceList")) {
        if (rejectFirst && url.searchParams.get("token") === "access-1") return signed(undefined, -20651);
        return signed({ deviceList: [] });
      }
      return signed({});
    }));

    await makeClient().login({ email, password });
    trace.length = 0;

    // Non-expired saved session: zero getAccountInfo probes, zero logins.
    expect(await makeClient().devices({ email, password })).toEqual([]);
    expect(trace).toEqual(["/api/v2/common/getDeviceList"]);

    // Rejected trusted session: still gets exactly one refresh and one retry, zero logins.
    trace.length = 0;
    rejectFirst = true;
    expect(await makeClient().devices({ email, password })).toEqual([]);
    expect(trace).toEqual(["/api/v2/common/getDeviceList", "/", "/api/v2/common/getDeviceList"]);
  });
});
