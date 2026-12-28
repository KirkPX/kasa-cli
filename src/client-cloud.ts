import { createHash, createHmac, randomUUID } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { getCACertificates } from "node:tls";
import { setTimeout as delay } from "node:timers/promises";
import { cloudCa } from "./cloud-ca.js";
import { z } from "zod";
import { ApiClient, type ApiResponse, type RequestOptions, type RetryInfo } from "./client.js";
import { ApiError, ConfigError, LoginError } from "./errors.js";

export const accountSchema = z.strictObject({ email: z.email(), password: z.string().min(1) });
export type KasaAccount = z.infer<typeof accountSchema>;
export type CloudOptions = {
  baseUrl: string;
  timeoutMs?: number;
  onRetry?: (info: RetryInfo) => void;
  onSession?: (state: "reused" | "renewed" | "sign-in") => void;
  sessions?: { read(): string | null; save(session: string): void; exclusive?<T>(action: () => Promise<T>): Promise<T> };
};
export type ClientKeys = { access: string; signing: string };
const app = "Kasa_Android_Mix";
const version = "3.4.451";
const expiration = z.union([z.number(), z.string()]).nullish();
const cloudCookie = z.object({
  name: z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/),
  value: z.string().regex(/^[\x21-\x7e]*$/).refine((value) => !/[;,]/.test(value)),
  path: z.string().startsWith("/"), expiresAt: z.number().optional(), secure: z.boolean(),
});
const sessionSchema = z.object({
  token: z.string().min(1), accountId: z.string().nullish(), refreshToken: z.string().nullish(),
  expiresAt: expiration, expiresIn: expiration, refreshExpiresAt: expiration, refreshExpiresIn: expiration,
  sessionId: z.string().nullish(), deviceKey: z.string().nullish(),
});
const savedSession = sessionSchema.extend({
  origin: z.string(), identity: z.string(), terminal: z.uuid(), server: z.string(),
  cookies: z.array(cloudCookie).default([]),
});
type SavedSession = z.infer<typeof savedSession> & { server: string };
type ActiveSession = Omit<SavedSession, "server"> & { server: URL };
export type AppClient = Pick<ApiClient, "request">;
type Verification = { emailCode(): Promise<string> };
export type CloudSession = { server: URL; token: string; accountId?: string | null };
const canRenew = (time: number | string | null | undefined) => typeof time !== "number" || time > Date.now() + 15_000;

function expiry(absolute: number | string | null | undefined, relative: number | string | null | undefined) {
  if (absolute != null) {
    const numeric = Number(absolute);
    const value = Number.isFinite(numeric) ? numeric * (numeric < 10_000_000_000 ? 1000 : 1) : Date.parse(String(absolute));
    if (Number.isFinite(value) && value > 0) return value;
  }
  if (relative != null) {
    const seconds = Number(relative);
    if (Number.isFinite(seconds) && seconds >= 0) return Date.now() + seconds * 1000;
  }
}

function collectCookies(headers: Headers, path: string, previous: ActiveSession["cookies"] = []) {
  const cookies = new Map(previous.map((cookie) => [`${cookie.name}\n${cookie.path}`, cookie]));
  for (const header of headers.getSetCookie()) {
    const [pair = "", ...attrs] = header.split(";");
    const equals = pair.indexOf("=");
    if (equals < 1) continue;
    const attributes = new Map(attrs.map((entry) => {
      const [name = "", ...value] = entry.trim().split("=");
      return [name.toLowerCase(), value.join("=")];
    }));
    const maxAge = attributes.get("max-age");
    const candidate = cloudCookie.safeParse({
      name: pair.slice(0, equals), value: pair.slice(equals + 1),
      path: attributes.get("path") || path.slice(0, path.lastIndexOf("/")) || "/",
      secure: attributes.has("secure"),
      expiresAt: maxAge !== undefined && /^-?\d+$/.test(maxAge)
        ? Date.now() + Number(maxAge) * 1000 : expiry(attributes.get("expires"), undefined),
    });
    if (!candidate.success) continue;
    const cookie = candidate.data;
    cookies.set(`${cookie.name}\n${cookie.path}`, cookie);
  }
  return [...cookies.values()].filter((cookie) => cookie.expiresAt === undefined || cookie.expiresAt > Date.now());
}
const cloudDevice = z.object({
  deviceId: z.string().min(1).optional(),
  appServerUrl: z.string().optional(),
  deviceModel: z.string(),
  deviceMac: z.string(),
  deviceName: z.string().optional(),
  deviceType: z.string().optional(),
  alias: z.string().optional(),
  fwVer: z.string().optional(),
  deviceHwVer: z.string().optional(),
  fwId: z.string().nullish(),
  hwId: z.string().nullish(),
  oemId: z.string().nullish(),
  lastSeen: z.unknown().optional(),
  lastSeenTime: z.unknown().optional(),
  lastOnlineTime: z.unknown().optional(),
  status: z.number().int(),
});
const deviceList = z.object({ deviceList: z.array(cloudDevice) });
const catalogPage = deviceList.extend({ currentIndex: z.number().int().nonnegative(), totalNum: z.number().int().nonnegative() });
export type CatalogView = { legacy: true } | { index: number; limit: number };
const release = z.object({
  fwVer: z.string().min(1), fwTitle: z.string().nullish(), fwReleaseDate: z.string().nullish(), fwReleaseLog: z.string().nullish(),
});
const envelope = z.object({ error_code: z.number().int(), result: z.unknown().optional() });
const services = {
  app: "nbu.iot-app-server.app-v2",
  security: "nbu.iot-security.appdevice-v2",
  cvm: "nbu.cvm-server-v2",
  alexa: "iot.alexa.tapo.prd",
  google: "iot.google.prd",
  oauth: "basic.oauth-server-v2.app.prd",
  iam: "nbu.iac.cloud.prd",
  analytics: "nbu.data-report-tp",
  accountAvatar: "account.avatar-v2",
  deviceAvatar: "device.avatar-v2",
  deviceConfig: "device.config-v2",
};
export type AppService = keyof typeof services;
export type AppSigning = "iam" | "analytics";
const serviceList = z.object({ serviceList: z.array(z.object({ serviceId: z.string(), serviceUrl: z.string() })) });
const thing = z.object({
  thingName: z.string().min(1), appServerUrl: z.string().nullish(), appServerUrlV2: z.string().nullish(), status: z.number().int().nullish(),
  roomId: z.string().nullish(), familyId: z.string().nullish(),
  deviceType: z.string().nullish(), model: z.string().nullish(), category: z.string().nullish(),
  thingModelId: z.string().nullish(),
  hwVer: z.string().nullish(), fwVer: z.string().nullish(), isSubThing: z.boolean().nullish(),
  lastSeen: z.unknown().optional(), lastSeenTime: z.unknown().optional(), lastOnlineTime: z.unknown().optional(),
});
const thingsPage = z.object({ page: z.number().int(), total: z.number().int().nonnegative(), data: z.array(thing) });
const shadows = z.object({
  shadows: z.array(z.object({ thingName: z.string(), version: z.number().int().nonnegative(),
    state: z.object({ reported: z.object({ on: z.boolean() }) }),
  })),
});
const status = (value: number | undefined | null): "online" | "offline" | "unknown" =>
  value === 1 ? "online" : value === 0 ? "offline" : "unknown";

function trustedUrl(value: string, service = false): URL {
  try {
    const url = new URL(value);
    const trusted = url.protocol === "https:" && !url.port &&
      (url.hostname === "tplinkcloud.com" || url.hostname.endsWith(".tplinkcloud.com") ||
        (service && url.hostname.endsWith(".tplinknbu.com")));
    const loopback = url.protocol === "http:" && url.hostname === "127.0.0.1";
    if ((trusted || loopback) && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) {
      return url;
    }
  } catch {
    // The error below does not echo an address that may contain credentials.
  }
  throw new ConfigError("The TP-Link cloud address is invalid.");
}

function aliasText(alias: string | undefined, type: string | undefined): string | undefined {
  if (!alias || !type?.startsWith("SMART.")) return alias;
  const decoded = Buffer.from(alias, "base64");
  if (decoded.toString("base64") !== alias) return alias;
  const text = decoded.toString("utf8");
  return text && !/[\p{C}\uFFFD]/u.test(text) ? text : alias;
}

export function lastSeenAt(...fields: unknown[]): string | null {
  for (const value of fields) {
    const number = typeof value === "number" ? value
      : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
    const ms = Number.isFinite(number) && number >= 1_000_000_000
      ? (number < 10_000_000_000 ? number * 1000 : number)
      : typeof value === "string" && /T.*(?:Z|[+-]\d\d:?\d\d)$/i.test(value) ? Date.parse(value) : NaN;
    if (Number.isFinite(ms) && ms >= 1_000_000_000_000 && ms <= Date.now() + 86_400_000) {
      return new Date(ms).toISOString();
    }
  }
  return null;
}

export async function readCloudPower(app: AppClient, id: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new ConfigError("The cloud device ID is invalid.");
  const reply = await app.request("/v1/things/shadows", { params: { thingNames: id } });
  const data = shadows.safeParse(reply.data);
  const row = data.success ? data.data.shadows.find(({ thingName }) => thingName === id) : undefined;
  if (!row) throw new ConfigError("TP-Link did not return cloud power state for the device.");
  return { on: row.state.reported.on, version: row.version };
}

export async function setCloudPower(app: AppClient, id: string, on: boolean): Promise<boolean> {
  const initial = await readCloudPower(app, id);
  if (initial.on === on) return false;
  await app.request(`/v1/things/${id}/shadows`, { method: "PATCH",
    body: { version: initial.version, state: { desired: { on } } } });
  for (let attempt = 0; attempt < 4; attempt++) {
    if ((await readCloudPower(app, id)).on === on) return true;
    if (attempt < 3) await delay(700);
  }
  throw new ConfigError("TP-Link accepted the power request, but the device has not reported that state yet.");
}

export class CloudClient {
  private terminal: string = randomUUID();
  private readonly origin: URL;
  private current?: { identity: string; session: Promise<CloudSession> };
  private accountContext?: { account: KasaAccount; identity: string; verification?: Verification };
  private active?: ActiveSession;
  private renewal?: Promise<ActiveSession>;
  private signedIn = false;
  constructor(private readonly options: CloudOptions, private readonly keys: ClientKeys) {
    this.origin = trustedUrl(options.baseUrl);
  }

  async login(account: KasaAccount, verification?: Verification, force = false): Promise<CloudSession> {
    const identity = createHash("sha256").update(JSON.stringify([account.email.trim().toLowerCase(), this.keys.access])).digest("hex");
    if (!force && this.current?.identity === identity) return this.current.session;
    this.accountContext = { account, identity, verification };
    const session = this.exclusive(() => this.openSession(account, identity, verification, force)).then((active) => {
      this.active = active;
      return this.publicSession(active);
    });
    this.current = { identity, session };
    try {
      return await session;
    } catch (error) {
      if (this.current?.session === session) this.current = undefined;
      throw error;
    }
  }

  private exclusive<T>(action: () => Promise<T>): Promise<T> {
    return this.options.sessions?.exclusive?.(action) ?? action();
  }

  private publicSession({ server, token, accountId }: ActiveSession): CloudSession {
    return { server, token, accountId };
  }

  private async openSession(account: KasaAccount, identity: string, verification?: Verification, force = false): Promise<ActiveSession> {
    const cached = this.readSession(identity);
    if (cached) {
      this.terminal = cached.terminal;
      if (!force) {
        if (canRenew(cached.expiresAt)) {
          this.options.onSession?.("reused");
          return cached;
        }
        const renewed = await this.refresh(cached);
        if (renewed) return renewed;
      }
    }
    return this.signIn(account, identity, verification);
  }

  /** Confirm that the active session is still accepted by TP-Link, renewing once if rejected. */
  async verifyAccount(account: KasaAccount, verification?: Verification): Promise<CloudSession> {
    const session = await this.login(account, verification);
    await this.authorized(session, (used, active) =>
      this.request(used.server, "/api/v2/account/getAccountInfo",
        { cloudUserName: account.email, supportBindAccount: false }, used.token, active));
    return this.active ? this.publicSession(this.active) : session;
  }

  private readSession(identity: string): ActiveSession | undefined {
    const raw = this.options.sessions?.read();
    if (!raw) return;
    try {
      const cache = savedSession.safeParse(JSON.parse(raw));
      if (cache.success && cache.data.origin === this.origin.origin && cache.data.identity === identity) {
        return { ...cache.data, server: this.accountServer(cache.data.server) };
      }
    } catch {
      // A malformed or obsolete stored session can be replaced by a valid sign-in.
    }
  }

  private saveSession(identity: string, server: URL, data: z.infer<typeof sessionSchema>, cookies: ActiveSession["cookies"]): ActiveSession {
    const { expiresAt, expiresIn, refreshExpiresAt, refreshExpiresIn, ...artifacts } = data;
    const record: SavedSession = {
      ...artifacts, expiresAt: expiry(expiresAt, expiresIn), refreshExpiresAt: expiry(refreshExpiresAt, refreshExpiresIn),
      identity, origin: this.origin.origin, terminal: this.terminal, server: server.origin, cookies,
    };
    this.options.sessions?.save(JSON.stringify(record));
    return { ...record, server };
  }

  private async refresh(cached: ActiveSession): Promise<ActiveSession | undefined> {
    if (!cached.refreshToken || !canRenew(cached.refreshExpiresAt)) return;
    let cookies = cached.cookies;
    try {
      const reply = await this.sendLegacy(cached.server, cached.token, "refreshToken", {
        appType: app, refreshToken: cached.refreshToken, terminalUUID: this.terminal,
      }, cached, (headers) => { cookies = collectCookies(headers, "/", cookies); });
      const refresh = sessionSchema.safeParse(reply);
      if (!refresh.success || refresh.data.token === cached.token) return;
      const session = this.saveSession(cached.identity, cached.server, {
        ...refresh.data, accountId: refresh.data.accountId ?? cached.accountId,
        refreshToken: refresh.data.refreshToken ?? cached.refreshToken,
        refreshExpiresAt: refresh.data.refreshExpiresAt ?? (refresh.data.refreshToken && refresh.data.refreshToken !== cached.refreshToken
          ? undefined : cached.refreshExpiresAt),
        sessionId: refresh.data.sessionId ?? cached.sessionId,
        deviceKey: refresh.data.deviceKey ?? cached.deviceKey,
      }, cookies);
      this.options.onSession?.("renewed");
      return session;
    } catch (error) {
      if (!sessionRejected(error) && !(error instanceof ApiError && [404, 405].includes(error.status))) throw error;
    }
  }

  private renewAfterRejection(rejected: CloudSession) {
    if (this.active && this.active.token !== rejected.token) return Promise.resolve(this.active);
    if (this.renewal) return this.renewal;
    const context = this.accountContext;
    if (!context || !this.active) throw new LoginError("TP-Link rejected the cloud session.");
    this.renewal = this.exclusive(async () => {
      const cached = this.readSession(context.identity) ?? this.active!;
      this.terminal = cached.terminal;
      if (cached.token !== rejected.token && canRenew(cached.expiresAt)) {
        this.options.onSession?.("reused");
        return cached;
      }
      return await this.refresh(cached) ?? await this.signIn(context.account, context.identity, context.verification);
    }).then((session) => {
      this.active = session;
      this.current = { identity: context.identity, session: Promise.resolve(this.publicSession(session)) };
      return session;
    });
    return this.renewal;
  }

  private async authorized<T>(session: CloudSession, send: (session: CloudSession, active?: ActiveSession) => Promise<T>): Promise<T> {
    const used = this.active ?? session;
    try {
      return await send(used, this.active);
    } catch (error) {
      if (!sessionRejected(error) || !this.active) throw error;
      const renewed = await this.renewAfterRejection(used);
      if (renewed.token === used.token) throw error;
      return send(renewed, renewed);
    }
  }

  private accountServer(address: string) {
    const server = trustedUrl(address);
    if (server.protocol !== this.origin.protocol ||
      (server.hostname === "127.0.0.1" && server.origin !== this.origin.origin)) {
      throw new LoginError("TP-Link returned an unexpected account server.");
    }
    return server;
  }

  private async signIn(account: KasaAccount, identity: string, verification?: Verification): Promise<ActiveSession> {
    if (this.signedIn) throw new LoginError("TP-Link rejected a new session. Try again later.");
    this.signedIn = true;
    const home = await this.request(this.origin, "/api/v2/account/getAccountStatusAndUrl",
      { appType: app, cloudUserName: account.email });
    const region = z.object({ appServerUrl: z.string().url() }).safeParse(home);
    if (!region.success) throw new LoginError("TP-Link did not return an account server.");
    const server = this.accountServer(region.data.appServerUrl);
    const credentials = {
      appType: app, appVersion: version, cloudPassword: account.password, cloudUserName: account.email,
      platform: "Android", refreshTokenNeeded: true, supportBindAccount: false,
      terminalUUID: this.terminal, terminalName: "Kasa CLI", terminalMeta: "Kasa CLI",
    };
    let auth: unknown;
    let cookies: ActiveSession["cookies"] = [];
    try {
      this.options.onSession?.("sign-in");
      auth = await this.request(server, "/api/v2/account/login", credentials, undefined, undefined,
        (headers) => { cookies = collectCookies(headers, "/api/v2/account/login", cookies); });
    } catch (error) {
      if (!(error instanceof CloudReplyError) || error.code !== -20677 || !verification) throw error;
      const mfaCode = await verification.emailCode();
      if (!/^\d{6}$/.test(mfaCode)) throw new LoginError("Enter the six-digit code from TP-Link.");
      auth = await this.request(server, "/api/v2/account/checkMFACodeAndLogin",
        { appType: app, cloudPassword: account.password, cloudUserName: account.email,
          code: mfaCode, terminalUUID: this.terminal }, undefined, undefined,
        (headers) => { cookies = collectCookies(headers, "/api/v2/account/checkMFACodeAndLogin", cookies); });
    }
    const session = sessionSchema.safeParse(auth);
    if (!session.success) throw new LoginError("TP-Link sign-in returned no session.");
    return this.saveSession(identity, server, session.data, cookies);
  }

  async devices(account: KasaAccount, verification?: { emailCode(): Promise<string> }, view?: CatalogView) {
    const session = await this.login(account, verification);
    const inventory = await this.deviceCatalog(session, view);
    const ready = inventory.some(({ id, type }) => id && /^SMART\./.test(type ?? ""));
    const current = ready ? await this.thingRegistry(session) : new Map<string, z.infer<typeof thing>>();
    return inventory.map(({ id, appServerUrl, fwId, hwId, oemId, ...device }) => {
      const row = id ? current.get(id) : undefined;
      if (!row && !/^SMART\./.test(device.type ?? "")) return device;
      return { ...device, status: status(row?.status),
        lastSeen: lastSeenAt(row?.lastSeen, row?.lastSeenTime, row?.lastOnlineTime) ?? device.lastSeen };
    });
  }

  async deviceCatalog(session: CloudSession, view?: CatalogView) {
    const reply = !view ? await this.sessionRequest(session, "/api/v2/common/getDeviceList", {})
      : "legacy" in view ? await this.legacyAppRequest(session, "getDeviceList", {})
      : await this.sessionRequest(session, "/api/v2/common/getDeviceListByPage", view);
    if (view && "index" in view) {
      const page = catalogPage.safeParse(reply);
      if (!page.success || page.data.currentIndex !== view.index || page.data.deviceList.length > view.limit) {
        throw new ConfigError("TP-Link returned an unexpected device list page.");
      }
    }
    const devices = deviceList.safeParse(reply);
    if (!devices.success) throw new ConfigError("TP-Link returned an unexpected device list.");
    return devices.data.deviceList.map((device) => ({
      id: device.deviceId ?? null,
      appServerUrl: device.appServerUrl ?? null,
      type: device.deviceType ?? null,
      name: aliasText(device.alias, device.deviceType) || device.deviceName || device.deviceModel,
      mac: device.deviceMac,
      model: device.deviceModel,
      status: status(device.status),
      firmware: device.fwVer ?? null,
      hardware: device.deviceHwVer ?? null,
      fwId: device.fwId ?? null, hwId: device.hwId ?? null, oemId: device.oemId ?? null,
      lastSeen: lastSeenAt(device.lastSeen, device.lastSeenTime, device.lastOnlineTime),
    }));
  }

  async firmwareReleases(session: CloudSession, device: {
    id: string; fwId: string | null; hwId: string | null; oemId: string | null; firmware: string | null;
  }, options: { legacy?: boolean; versions?: boolean }) {
    if (!device.fwId || !device.hwId || !device.oemId || !device.firmware) {
      throw new ConfigError("TP-Link did not supply the firmware, hardware and vendor IDs needed for a release search.");
    }
    const params = { deviceId: device.id, fwId: device.fwId, hwId: device.hwId, oemId: device.oemId, locale: "en_US" };
    const reply = options.legacy ? await this.legacyAppRequest(session,
      options.versions ? "getIntlFwVersions" : "getSecureFwList",
      options.versions ? { ...params, devFwCurrentVer: device.firmware } : { ...params, currentFwVer: device.firmware })
      : await this.sessionRequest(session, `/api/v2/common/${options.versions ? "getIntlFwVersions" : "getIntlFwList"}`,
        { ...params, devFwCurrentVer: device.firmware });
    const result = z.object({ [options.legacy && options.versions ? "fwVersions" : "fwList"]: z.array(release) }).safeParse(reply);
    if (!result.success) throw new ConfigError("TP-Link returned an unexpected firmware release list.");
    return Object.values(result.data)[0]!;
  }

  async thingRegistry(session: CloudSession, app?: AppClient): Promise<Map<string, z.infer<typeof thing>>> {
    const connection = app ?? await this.appService(session);
    const result = new Map<string, z.infer<typeof thing>>();
    let total: number | undefined;
    for (let page = 0; page < 100; page++) {
      const { data } = await connection.request("/v2/things", { params: {
        page, pageSize: 20, includePcDevice: true, includeKasaShareDevices: true,
        includeMatterDevice: true, includeExternalVendorDeviceInfo: true,
      } });
      const parsed = thingsPage.safeParse(data);
      if (!parsed.success || parsed.data.page !== page ||
          (total !== undefined && total !== parsed.data.total)) break;
      total = parsed.data.total;
      for (const row of parsed.data.data) {
        if (result.has(row.thingName)) throw new ConfigError("The TP-Link device list changed during the read. Try again.");
        result.set(row.thingName, row);
      }
      if (result.size === total) return result;
      if (result.size > total || !parsed.data.data.length) break;
    }
    throw new ConfigError("TP-Link returned an incomplete app device list.");
  }

  async setAlias(session: CloudSession, id: string, name: string, type: string | null): Promise<void> {
    const alias = type?.startsWith("SMART.") ? Buffer.from(name, "utf8").toString("base64") : name;
    await this.sessionRequest(session, "/api/v2/common/setAlias", { deviceId: id, alias });
  }

  async passthrough(session: CloudSession, device: { id: string; appServerUrl: string | null; type: string | null },
    command: object): Promise<unknown> {
    const origin = this.deviceServer(session, device.appServerUrl);
    const params = { deviceId: device.id, requestData: JSON.stringify(command) };
    const legacy = device.type?.startsWith("IOT.");
    const reply = await this.sessionRequest(session, legacy ? "/" : "/api/v2/common/passthrough",
      legacy ? { method: "passthrough", params } : params, origin);
    const relay = z.object({ responseData: z.string() }).safeParse(reply);
    if (!relay.success) throw new ConfigError("TP-Link did not return a response from the device.");
    try { return JSON.parse(relay.data.responseData) as unknown; }
    catch { throw new ConfigError("TP-Link returned invalid device data."); }
  }

  async unbind(session: CloudSession, id: string, email: string): Promise<void> {
    await this.sessionRequest(session, "/api/v2/common/unbindDevice", { deviceId: id, cloudUserName: email });
  }

  async appService(session: CloudSession, service: AppService = "app", withoutToken = false): Promise<AppClient> {
    const id = services[service];
    if (service === "iam" || service === "analytics") {
      if (!session.accountId) throw new ConfigError("TP-Link did not return the account ID needed to find this service.");
      const byId = await this.request(session.server, "/api/v2/common/getAppServiceUrlById",
        { serviceIds: [id], accountId: session.accountId });
      const result = serviceList.safeParse(byId);
      const address = result.success ? result.data.serviceList.find((item) => item.serviceId === id)?.serviceUrl : undefined;
      if (!address) throw new ConfigError("TP-Link did not return the requested app service.");
      return this.appClient(session, address, service, true);
    }
    const upload = service === "accountAvatar" || service === "deviceAvatar" || service === "deviceConfig";
    const reply = await this.sessionRequest(session, upload ? "/api/v2/common/getWebServiceInfo" : "/api/v2/common/getAppServiceUrl",
      { serviceIds: [id] });
    const known = z.object({ serviceUrls: z.record(z.string(), z.string()) }).safeParse(reply);
    const address = known.success && Object.hasOwn(known.data.serviceUrls, id) ? known.data.serviceUrls[id] : undefined;
    if (!address) throw new ConfigError("TP-Link did not return the requested app service.");
    return this.appClient(session, address, service, withoutToken);
  }

  async thingService(session: CloudSession, thingId: string): Promise<AppClient> {
    const fallback = await this.appService(session);
    const thing = (await this.thingRegistry(session, fallback)).get(thingId);
    const address = thing?.appServerUrlV2 || thing?.appServerUrl;
    return address ? this.appClient(session, address, "app", false) : fallback;
  }

  private appClient(session: CloudSession, address: string, service: AppService, withoutToken: boolean): AppClient {
    const server = trustedUrl(address, true);
    if (server.protocol !== session.server.protocol ||
        (server.hostname === "127.0.0.1" && server.origin !== session.server.origin)) {
      throw new ConfigError("TP-Link returned an unexpected app server.");
    }
    const gatewayHeaders: Record<string, string> = service === "alexa" || service === "google"
      ? {
          Authorization: session.token, Locale: "en_US", "Content-Type": "application/json;charset=UTF-8", "x-strict": "0",
          ...(service === "alexa" ? { "X-App-Type": "Tapo", "X-App-Os": "Android", "X-App-Ver": version }
            : { "X-App-Type": "Android" }),
        }
      : service === "oauth" || service === "iam" || service === "analytics" ||
          service === "accountAvatar" || service === "deviceAvatar" || service === "deviceConfig"
        ? { "Content-Type": "application/json;charset=UTF-8" }
        : {
          ...(withoutToken ? {} : { Authorization: `ut|${session.token}` }),
          "app-cid": `app:${app}:${this.terminal}`,
          "x-app-name": app, "x-app-version": version, "x-term-id": this.terminal,
          "x-ospf": "Android 14", "x-net-type": "wifi", "x-strict": "0", "x-locale": "en_US",
          "x-kasa-canary-user": "false", "User-Agent": `${app}/${version}(Pixel/;Android 14)`,
        };
    return { request: <T>(path: string, opts: RequestOptions = {}): Promise<ApiResponse<T>> => {
      const auth = opts.headers?.Authorization ?? gatewayHeaders.Authorization;
      const tokenInHeader = auth === session.token || auth === `ut|${session.token}`;
      const tokenInQuery = opts.params?.token === session.token;
      const body = opts.body as Record<string, unknown> | undefined;
      const tokenInBody = body?.token === session.token;
      const send = async (used: CloudSession, active?: ActiveSession) => {
        const client = this.httpClient(server);
        const response = await client.request<T>(path, {
          ...opts,
          params: tokenInQuery ? { ...opts.params, token: used.token } : opts.params,
          body: tokenInBody ? { ...body, token: used.token } : opts.body,
          headers: {
            ...gatewayHeaders, ...opts.headers, ...this.cookieHeader(active, server, path),
            ...(tokenInHeader ? { Authorization: auth === session.token ? used.token : `ut|${used.token}` } : {}),
          },
        });
        const status = z.object({ error_code: z.number().optional(), errorCode: z.number().optional() }).safeParse(response.data);
        const code = status.success ? status.data.error_code ?? status.data.errorCode : undefined;
        if (code !== undefined && rejectedCodes.has(code)) throw new CloudReplyError(code);
        return response;
      };
      return tokenInHeader || tokenInQuery || tokenInBody ? this.authorized(session, send) : send(session);
    } };
  }

  cloudQuery(token?: string) {
    return {
      appName: app, appVer: version, netType: "wifi", termID: this.terminal, ospf: "Android 14",
      brand: "TPLINK", locale: "en_US", model: "Pixel", termName: "Kasa CLI", termMeta: "Kasa CLI", token,
    };
  }

  async signedAppRequest(path: string, body: object | undefined, session?: CloudSession): Promise<unknown> {
    if (!/^\/api\/v2\/[A-Za-z][A-Za-z0-9/]*$/.test(path)) {
      throw new ConfigError("The signed TP-Link operation has an invalid path.");
    }
    return session ? this.sessionRequest(session, path, body) : this.request(this.origin, path, body);
  }

  async legacyAppRequest(session: CloudSession, method: string, params: object, deviceId?: string): Promise<unknown> {
    let server = session.server;
    if (deviceId !== undefined) {
      const device = (await this.deviceCatalog(session)).find(({ id }) => id === deviceId);
      if (!device) throw new ConfigError("The device is not in this TP-Link account.");
      server = this.deviceServer(session, device.appServerUrl);
    }
    return this.authorized(session, (used, active) =>
      this.sendLegacy(deviceId === undefined ? used.server : server, used.token, method, params, active));
  }

  private async sendLegacy(server: URL, token: string, method: string, params: object, active?: ActiveSession,
    onHeaders?: RequestOptions["onHeaders"]): Promise<unknown> {
    const reply = await this.httpClient(server).request("/", {
      method: "POST", body: { method, params }, params: this.cloudQuery(token),
      headers: this.cookieHeader(active, server, "/"), onHeaders,
    });
    return cloudResult(reply.data);
  }

  private deviceServer(session: CloudSession, deviceAddress: string | null): URL {
    const server = deviceAddress ? trustedUrl(deviceAddress) : session.server;
    if (server.protocol !== session.server.protocol ||
        (server.hostname === "127.0.0.1" && server.origin !== session.server.origin)) {
      throw new ConfigError("TP-Link returned an unexpected device server.");
    }
    return server;
  }

  private sessionRequest(session: CloudSession, path: string, body: object | undefined, server?: URL): Promise<unknown> {
    return this.authorized(session, (used, active) => this.request(server ?? used.server, path, body, used.token, active));
  }

  private cookieHeader(active: ActiveSession | undefined, server: URL, route: string): Record<string, string> {
    if (!active || active.server.origin !== server.origin) return {};
    const path = route.split("?", 1)[0]!;
    const cookies = active.cookies.filter((cookie) =>
      (cookie.expiresAt === undefined || cookie.expiresAt > Date.now()) &&
      (!cookie.secure || server.protocol === "https:") &&
      (path === cookie.path || path.startsWith(cookie.path.endsWith("/") ? cookie.path : `${cookie.path}/`)));
    return cookies.length ? { Cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") } : {};
  }

  private httpClient(server: URL, maxRetries = 2) {
    return new ApiClient({
      baseUrl: server.origin, apiKey: "", timeoutMs: this.options.timeoutMs, maxRetries,
      onRetry: this.options.onRetry, hideErrorDetails: true,
      fetcher: server.protocol === "https:" ? cloudFetch : undefined,
    });
  }

  private async request(server: URL, path: string, body: object | undefined, token?: string,
    active?: ActiveSession, onHeaders?: RequestOptions["onHeaders"]): Promise<unknown> {
    const nonce = randomUUID();
    const timestamp = "9999999999";
    const md5 = createHash("md5").update(body === undefined ? "" : JSON.stringify(body)).digest("base64");
    const signature = createHmac("sha1", this.keys.signing)
      .update([md5, timestamp, nonce, path].join("\n")).digest("hex");
    const reply = await this.httpClient(server, path === "/api/v2/account/login" ? 1 : 2).request(path, {
      method: "POST", body,
      params: this.cloudQuery(token),
      onHeaders,
      headers: {
        ...this.cookieHeader(active, server, path),
        "Content-MD5": md5,
        "X-Authorization": `Timestamp=${timestamp}, Nonce=${nonce}, AccessKey=${this.keys.access}, Signature=${signature}`,
      },
    });
    return cloudResult(reply.data);
  }
}

function cloudResult(reply: unknown) {
  const message = envelope.safeParse(reply);
  if (!message.success) throw new ConfigError("TP-Link cloud returned an invalid response.");
  if (message.data.error_code !== 0) throw new CloudReplyError(message.data.error_code);
  return message.data.result;
}

class CloudReplyError extends LoginError {
  constructor(readonly code: number) {
    super(code === -20677 ? "TP-Link requires an email verification code."
      : code === -20601 ? "TP-Link rejected the account email or password."
      : `The TP-Link cloud request failed (code ${code}).`,
    code === -20677 ? "Run `kasa login --email-code` and enter the code." : undefined);
  }
}

const rejectedCodes = new Set([-20651, -20652, -20655, -20656, -20675]);
function sessionRejected(error: unknown) {
  return (error instanceof CloudReplyError && rejectedCodes.has(error.code))
    || (error instanceof ApiError && error.status === 401);
}

// This endpoint uses TP-Link's CA. The trust change applies only to the vendor request.
const cloudFetch: typeof fetch = (url, init) => {
  const target = trustedUrl(new URL(String(url)).origin, true);
  const requestUrl = new URL(String(url));
  if (target.protocol !== "https:") throw new ConfigError("TP-Link cloud requires HTTPS.");
  return new Promise((resolve, reject) => {
    const responseError = (error: unknown) => reject(new TypeError("Cloud connection failed", { cause: error }));
    const req = httpsRequest(requestUrl, {
      ca: target.hostname.endsWith(".tplinknbu.com")
        ? [cloudCa, ...getCACertificates("default")] : cloudCa,
      method: init?.method, signal: init?.signal ?? undefined,
      headers: Object.fromEntries(new Headers(init?.headers)), rejectUnauthorized: true,
    }, (res) => {
      const status = res.statusCode ?? 502;
      if (status >= 300 && status < 400) {
        res.resume();
        responseError(new Error("Unexpected redirect"));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2_000_000) req.destroy(new Error("Cloud reply exceeds its size limit"));
        else chunks.push(chunk);
      });
      res.on("error", responseError);
      res.on("end", () => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) for (const item of value) headers.append(name, item);
          else if (value !== undefined) headers.set(name, value);
        }
        resolve(new Response(status === 204 ? null : Uint8Array.from(Buffer.concat(chunks)), {
          status, statusText: res.statusMessage, headers,
        }));
      });
    });
    req.on("error", responseError);
    const body = init?.body;
    req.end(body instanceof ArrayBuffer ? Buffer.from(body) : typeof body === "string" ? body : undefined);
  });
};
