import { createHash, createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { loadCatalog, type CloudContract } from "../src/cloud-contract.js";
import { appCall } from "../src/cli/commands/app-call.js";

const catalog = await loadCatalog();

it("keeps the cloud catalog out of the eager entry and app-call command chunks", () => {
  const dist = resolve(import.meta.dirname ?? ".", "../dist");
  const files = readdirSync(dist).filter((f) => f.endsWith(".js"));
  const eager = files.filter((f) => f === "index.js" || f.startsWith("app-call-"));
  expect(eager.length).toBeGreaterThanOrEqual(2);
  for (const file of eager) {
    expect(readFileSync(join(dist, file), "utf-8")).not.toContain("AccountV2Api.getAccountInfo");
  }
});

const base = "http://127.0.0.1:9";
const options = { baseUrl: base, json: true, yes: true };
const proofToken = "fake-session-token";
const accountId = "fixture-account";
function credentials() {
  vi.stubEnv("KASA_EMAIL", "tester@example.test");
  vi.stubEnv("KASA_PASSWORD", "fixture-app-password");
  vi.stubEnv("KASA_CLOUD_ACCESS_KEY", "fixture-access");
  vi.stubEnv("KASA_CLOUD_SIGNING_KEY", "fixture-signing");
  vi.stubEnv("KASA_IAM_ACCESS_KEY", "fixture-iam");
  vi.stubEnv("KASA_IAM_SIGNING_KEY", "iam-fake-signature-key");
  vi.stubEnv("KASA_ANALYTICS_ACCESS_KEY", "fixture-analytics");
  vi.stubEnv("KASA_ANALYTICS_SIGNING_KEY", "analytics-fake-signature-key");
}

function fakeCloud(contract: CloudContract, response: unknown) {
  credentials();
  const path = contract.path.replace(/\{([^}]+)\}/g, (_, key: string) => encodeURIComponent(`fixture-${key}`));
  const expected = new URL(path, base);
  const requests: { url: URL; init: RequestInit }[] = [];
  const authRoutes: string[] = [];
  const fetcher = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const signed = (result?: unknown) => Response.json({ error_code: 0, result });
    if (url.pathname === "/api/v2/account/getAccountStatusAndUrl") {
      authRoutes.push("region");
      return signed({ appServerUrl: base });
    }
    if (url.pathname === "/api/v2/account/login") {
      authRoutes.push("login");
      return signed({ token: proofToken, accountId });
    }
    if (url.pathname === "/api/v2/account/getAccountInfo" &&
        JSON.parse(String(init.body)).cloudUserName === "tester@example.test") return signed({ accountId });
    if (url.pathname === "/api/v2/common/getAppServiceUrl" ||
      (url.pathname === "/api/v2/common/getWebServiceInfo" && contract.unwrapCloudResult)) {
      authRoutes.push("service");
      const { serviceIds } = JSON.parse(String(init.body)) as { serviceIds: string[] };
      return signed({ serviceUrls: Object.fromEntries(serviceIds.map((id) => [id, base])) });
    }
    if (url.pathname === "/api/v2/common/getAppServiceUrlById" &&
        (contract.service === "iam" || contract.service === "analytics")) {
      authRoutes.push("service-by-id");
      const expectedId = contract.service === "iam" ? "nbu.iac.cloud.prd" : "nbu.data-report-tp";
      expect(JSON.parse(String(init.body))).toEqual({ accountId, serviceIds: [expectedId] });
      expect(url.searchParams.get("token")).toBeNull();
      return signed({ serviceList: [{ serviceId: expectedId, serviceUrl: base }] });
    }
    if (url.pathname === "/api/v2/common/getDeviceList" && contract.serverByDevice) {
      authRoutes.push("device-list");
      return signed({ deviceList: [{ deviceId: "example", appServerUrl: base, status: 1,
        deviceMac: "020000000001", deviceModel: "fixture" }] });
    }
    if (url.pathname === "/v2/things" && contract.serverByThing) {
      authRoutes.push("things");
      return Response.json({ page: 0, total: 1, data: [{ thingName: "fixture-thingName", appServerUrlV2: base }] });
    }
    if (url.pathname !== expected.pathname) throw new Error("Unexpected fake route");
    requests.push({ url, init });
    if (contract.service === "signed" || contract.service === "legacy" || contract.unwrapCloudResult) {
      return signed(response ?? undefined);
    }
    if (contract.service === "analytics") return signed();
    return response === null ? new Response(null, { status: 204 }) : Response.json(response);
  });
  vi.stubGlobal("fetch", fetcher);
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  return { output, requests, authRoutes, fetcher, expected };
}

type Shape = CloudContract["result"];
function fixture(shape: Shape): unknown {
  if (typeof shape === "string") {
    return { integer: 2, number: 1.5, boolean: true, string: "example", json: { data: "sample" }, empty: null }[shape];
  }
  if (shape[0] === "list" || shape[0] === "strings") return [fixture(shape[1])];
  if (shape[0] === "map") return { example: fixture(shape[1]) };
  const model = catalog.models[String(shape[1])]!;
  if (Array.isArray(model)) return model[1];
  return Object.fromEntries(Object.entries(model).map(([key, field]) => [key, fixture(field)]));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function testRoute(operation: string, contract: CloudContract, file?: string) {
  const reply = fixture(contract.result);
  const response = contract.service === "oauth" ? { ...reply as object, error_code: 0 } : reply;
  const f = fakeCloud(contract, response);
  const path = Object.fromEntries(contract.pathFields.map((key) => [key, `fixture-${key}`]));
  const query = Object.fromEntries(Object.entries(contract.query).map(([key, shape]) => [key, fixture(shape)]));
  const inputHeaders = Object.fromEntries(Object.keys(contract.inputHeaders ?? {}).map((key) =>
    [key, key === "x-country-code" ? "US" : "private-test-jwt"]));
  const inputBody = contract.body && fixture(contract.body);
  const data = JSON.stringify({ path, query, body: inputBody, headers: inputHeaders });

  await appCall("run", operation, { ...options, data, file, dryRun: true });
  expect(f.fetcher).not.toHaveBeenCalled();
  if (contract.method !== "GET") {
    await expect(appCall("run", operation, { ...options, data, file, readOnly: true })).rejects.toThrow();
    expect(f.fetcher).not.toHaveBeenCalled();
  }
  await appCall("run", operation, { ...options, data, file });
  expect(f.requests).toHaveLength(1);
  const sent = f.requests[0]!;
  expect(sent.init.method).toBe(contract.method);
  let body = inputBody;
  if (contract.service === "legacy") body = { method: contract.rpcMethod, params: inputBody };
  if (contract.service === "oauth") body = { ...inputBody as object, token: proofToken };
  if (contract.service === "analytics" || contract.source === "IAMApi.uploadShowedTask") {
    body = { ...inputBody as object, accountId };
  }
  const headers = new Headers(sent.init.headers);
  if (contract.service === "analytics") {
    expect(headers.get("Content-Encoding")).toBe("gzip");
    expect(JSON.parse(gunzipSync(Buffer.from(sent.init.body as ArrayBuffer)).toString())).toEqual(body);
  } else if (contract.formFile) {
    const form = await new Response(sent.init.body, { headers }).formData();
    const part = form.get(contract.formFile.part) as File;
    expect(part.name).toBe(contract.formFile.filename);
    expect(await part.text()).toBe("fixture upload bytes");
    const mime = contract.formFile.contentType;
    if (mime) expect(part.type).toBe(mime);
  } else expect(sent.init.body && JSON.parse(String(sent.init.body))).toEqual(body);
  for (const [key, val] of f.expected.searchParams) expect(sent.url.searchParams.get(key)).toBe(val);
  for (const [key, val] of Object.entries(query)) {
    const value = key === "accountId" && contract.service === "iam" ? accountId : val;
    expect(sent.url.searchParams.getAll(key)).toEqual((Array.isArray(value) ? value : [value]).map(String));
  }
  if (contract.service === "signed") {
    expect(headers.get("Content-MD5")).toBe(createHash("md5").update(body === undefined ? "" : JSON.stringify(body)).digest("base64"));
    expect(headers.get("X-Authorization")).toMatch(/AccessKey=fixture-access/);
    expect(sent.url.searchParams.get("token")).toBe(contract.anonymous ? null : proofToken);
  } else if (contract.service === "iam" || contract.service === "analytics") {
    expect(headers.get("Authorization")).toBe(contract.sessionTokenHeader ? proofToken : null);
    if (contract.signing) {
      const stamp = contract.signing === "iam" ? "Timestamp" : "TimeStamp";
      const match = headers.get("X-Authorization")!.match(new RegExp(
        `^Id=0,${stamp}=(\\d+),AccessKey=fixture-${contract.signing},Signature=([a-f0-9]{40})$`));
      expect(match).not.toBeNull();
      const md5 = createHash("md5").update(body === undefined ? "" : JSON.stringify(body)).digest("base64");
      expect(match![2]).toBe(createHmac("sha1", `${contract.signing}-fake-signature-key`)
        .update([md5, match![1], "0", sent.url.pathname].join("\n")).digest("hex"));
    }
  } else {
    const expected = contract.service === "alexa" || contract.service === "google" ? proofToken
      : contract.service === "app" || contract.service === "cvm" || contract.service === "security"
        ? contract.withoutToken ? null : `ut|${proofToken}` : null;
    expect(headers.get("Authorization")).toBe(expected);
    for (const [header, value] of Object.entries(contract.headers ?? {})) expect(headers.get(header)).toBe(value);
  }
  for (const [header, value] of Object.entries(inputHeaders)) expect(headers.get(header)).toBe(value);
  const signedIn = ["region", "login"];
  if (contract.anonymous) expect(f.authRoutes).toEqual([]);
  else if (contract.service === "signed") expect(f.authRoutes).toEqual(signedIn);
  else if (contract.service === "legacy") {
    expect(sent.url.searchParams.get("token")).toBe(proofToken);
    expect(f.authRoutes).toEqual([...signedIn, ...(contract.serverByDevice ? ["device-list"] : [])]);
  } else expect(f.authRoutes).toEqual([...signedIn, contract.service === "iam" || contract.service === "analytics"
    ? "service-by-id" : "service", ...(contract.serverByThing ? ["things"] : [])]);
  expect(JSON.stringify(f.output.mock.calls)).not.toContain(proofToken);
  expect(JSON.stringify(f.output.mock.calls)).not.toContain("private-test-jwt");
}

it.each(Object.entries(catalog.routes))("sends the app request for %s to its designated service", async (operation, contract) => {
  if (!contract.formFile) return testRoute(operation, contract);
  const dir = await mkdtemp(join(tmpdir(), "kasa-app-call-"));
  try {
    const file = join(dir, "photo");
    await writeFile(file, "fixture upload bytes");
    await testRoute(operation, contract, file);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

it("validates types and rejects unlisted destinations before any network contact", async () => {
  const operation = "GET /v1/geofencing/status/{terminalId}";
  const f = fakeCloud(catalog.routes[operation]!, {});
  for (const data of [
    '{"path":{"terminalId":"../other"}}', '{"path":{"terminalId":".." }}',
    '{"path":{"terminalId":"a"},"query":{"host":"https://example.test"}}',
    '{"path":{"terminalId":"a"},"body":{}}',
  ]) await expect(appCall("run", operation, { ...options, data })).rejects.toThrow();
  await expect(appCall("run", "GET https://example.test", options)).rejects.toThrow("Choose an app operation");
  expect(f.fetcher).not.toHaveBeenCalled();
});

it("passes a saved in-app messaging token to its next request without printing it", async () => {
  const operation = "GET /app/v3/jwt";
  const contract = catalog.routes[operation]!;
  const privateToken = "private-iam-token";
  const value = { token: privateToken, ttl: 60 };
  const f = fakeCloud(contract, value);
  const headers = { "x-country-code": "US" };
  await appCall("run", operation, { ...options, data: JSON.stringify({ headers }), saveAs: "iam-reply" });
  const body = JSON.parse(String(f.output.mock.calls.at(-1)?.[0]));
  expect(body).toMatchObject({ savedAs: "iam-reply", ok: true });
  expect(body).not.toHaveProperty("data");

  const nextOperation = "GET /app/v3/materials";
  const next = catalog.routes[nextOperation]!;
  const nextCloud = fakeCloud(next, fixture(next.result));
  const data = JSON.stringify({
    query: { materialType: "notification+webpage,notification+modal" },
    headers: { ...headers, "X-Authorization-JWT": { $reply: "iam-reply", field: "token" } },
  });
  await appCall("run", nextOperation, { ...options, data });
  expect(new Headers(nextCloud.requests[0]?.init.headers).get("X-Authorization-JWT")).toBe(privateToken);
  expect(JSON.stringify(nextCloud.output.mock.calls)).not.toContain(privateToken);
  await appCall("forget", "iam-reply", options);
  expect(JSON.parse(String(nextCloud.output.mock.calls.at(-1)?.[0])).changed).toBe(true);
});

it("uses stored signing credentials and never prints their values", async () => {
  const operation = "GET /v1/canary/terminal-user";
  const contract = catalog.routes[operation]!;
  const f = fakeCloud(contract, fixture(contract.result));
  vi.stubEnv("KASA_IAM_ACCESS_KEY", "");
  vi.stubEnv("KASA_IAM_SIGNING_KEY", "");
  const data = JSON.stringify({
    query: { serviceId: "fixture", terminalId: "fixture" }, headers: { "x-country-code": "US" },
  });
  await expect(appCall("run", operation, { ...options, data })).rejects.toThrow("KASA_IAM_ACCESS_KEY");
  expect(f.fetcher).not.toHaveBeenCalled();
  const dir = await mkdtemp(join(tmpdir(), "kasa-app-call-"));
  try {
    const dataFile = join(dir, "credentials.json");
    await writeFile(dataFile, '{"access":"example-key","signing":"private-signing-key"}', { mode: 0o600 });
    await appCall("set-signing", "iam", { ...options, dataFile });
    await appCall("run", operation, { ...options, data });
    expect(new Headers(f.requests[0]?.init.headers).get("X-Authorization")).toContain("AccessKey=example-key");
    expect(JSON.stringify(f.output.mock.calls)).not.toMatch(/example-key|private-signing-key/);
    await appCall("forget-signing", "iam", options);
    await expect(appCall("run", operation, { ...options, data })).rejects.toThrow("KASA_IAM_ACCESS_KEY");
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

it("validates the application response even after a successful HTTP call", async () => {
  const operation = "GET /v1/geofencing/place";
  const contract = catalog.routes[operation]!;
  fakeCloud(contract, { errorCode: 919 });
  await expect(appCall("run", operation, { ...options, data: '{"query":{"page":0,"pageSize":20}}' }))
    .rejects.toThrow("TP-Link refused");
});

it("rejects a successful HTTP reply with a different response shape", async () => {
  const operation = "GET /v1/geofencing/place";
  fakeCloud(catalog.routes[operation]!, { unrecognized: "value" });
  await expect(appCall("run", operation, { ...options, data: '{"query":{"page":0,"pageSize":20}}' }))
    .rejects.toThrow("does not match the app contract");
});
