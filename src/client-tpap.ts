import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ConfigError, InterruptedError, NetworkError, TimeoutError } from "./errors.js";
import { factoryAdvertisement, localHost, normalizeMac, type Advertisement } from "./kasa-discovery.js";
import { devicePost, parseDeviceJson } from "./client-local-http.js";
export { localHost, normalizeMac } from "./kasa-discovery.js";
import { factoryExchange, factoryPasscode, TpapCipher, verifyDevice } from "./tpap-crypto.js";
import { KlapSession } from "./client-klap.js";

type Credentials = { email: string; password: string };
type DeviceOptions = { host: string; mac: string; timeoutMs?: number; account?: Credentials; factoryPassword?: string };
type SetupSession = { query(method: string, params?: unknown): Promise<unknown> };
const envelope = z.object({ error_code: z.number().int(), result: z.unknown().optional() });
const binary64 = z.string().min(4).max(8192).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const registerReply = z.object({
  cipher_suites: z.literal(1), encryption: z.literal("aes_128_ccm"),
  dev_random: binary64, dev_salt: binary64, dev_share: binary64,
  iterations: z.number().int().min(1).max(100_000).default(10_000),
  extra_crypt: z.object({ type: z.string(), params: z.unknown().optional() }).nullish(),
});
const shareReply = z.object({
  dev_confirm: binary64, stok: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  start_seq: z.number().int().min(0).max(0xffffffff),
  dac_ca: z.string().optional(), dac_ica: z.string().optional(), dac_proof: z.string().optional(),
});

function decoded<T>(schema: z.ZodType<T>, value: unknown, name: string): T {
  const checked = schema.safeParse(value);
  if (!checked.success) throw new ConfigError(`Unexpected ${name} from the plug.`);
  return checked.data;
}

function result(data: unknown, operation: string): unknown {
  const response = decoded(envelope, data, operation);
  if (response.error_code !== 0) {
    throw new ConfigError(`The plug refused ${operation} (device code ${response.error_code}).`);
  }
  return response.result;
}

/** The setup client requires a matching factory device before opening a session. */
export class SetupClient {
  constructor(private readonly session: SetupSession) {}

  static async connect(options: DeviceOptions): Promise<SetupClient> {
    const host = localHost(options.host);
    const mac = normalizeMac(options.mac);
    const timeout = options.timeoutMs ?? 5000;
    const detected = await factoryAdvertisement(host, timeout);
    if (normalizeMac(detected.mac) !== mac) throw new ConfigError("A different plug answered at that address.");
    if (detected.protocol === "KLAP") return new SetupClient(await KlapSession.connect(detected,
      options.account ?? { email: "", password: "" }, timeout, options.factoryPassword));
    return new SetupClient(await TpapSession.connect(detected, timeout));
  }

  async setupCapabilities(): Promise<{ id: string; ver_code: number }[]> {
    const parts = z.object({ component_list: z.array(z.object({
      id: z.string(), ver_code: z.number().int().nonnegative(),
    })) });
    return decoded(parts, await this.session.query("qs_component_nego"), "setup capability list").component_list;
  }

  async scan(): Promise<{ ssid: string; security: string }[]> {
    const scan = z.object({ ap_list: z.array(z.object({ ssid: z.string(), key_type: z.string() })) });
    const reply = decoded(scan, await this.session.query("get_wireless_scan_info", { start_index: 0 }), "Wi-Fi scan");
    return reply.ap_list.map((ap) => ({ ssid: Buffer.from(ap.ssid, "base64").toString("utf8"), security: ap.key_type }));
  }

  async join(ssid: string, password: string, credentials: Credentials, signal?: AbortSignal, onWrite?: () => void): Promise<"accepted" | "unconfirmed"> {
    if (signal?.aborted) throw new InterruptedError();
    const encode = (value: string) => Buffer.from(value).toString("base64");
    const time = decoded(z.record(z.string(), z.unknown()), await this.session.query("get_device_time"), "plug time");
    if (signal?.aborted) throw new InterruptedError();
    try {
      onWrite?.();
      await this.session.query("set_qs_info", {
        account: { username: encode(credentials.email), password: encode(credentials.password) },
        wireless: { ssid: encode(ssid), password: encode(password), key_type: "wpa2_psk" },
        time,
      });
      return "accepted";
    } catch (error) {
      // Some plugs leave the setup network immediately upon receiving the command.
      if (error instanceof TimeoutError || error instanceof NetworkError) return "unconfirmed";
      throw error;
    }
  }

}
 
export class TpapSession {
  private constructor(
    private readonly host: string,
    private readonly timeoutMs: number,
    private readonly cipher: TpapCipher,
    private readonly token: string,
    private sequence: number,
  ) {}

  static async connect(device: Advertisement, timeout: number, account?: Credentials): Promise<TpapSession> {
    const host = localHost(device.address);
    const mac = normalizeMac(device.mac);
    const settings = device.tpap;
    if (settings?.tls !== 0 || ![0, 80, undefined].includes(settings.port) || device.port !== 80) {
      throw new ConfigError("This device uses an unsupported TPAP connection.");
    }
    const factory = account === undefined && device.factory === true && settings.pake.includes(0);
    if (!factory && (!account || !settings.pake.includes(2))) {
      throw new ConfigError("The device did not offer the expected TPAP sign-in.");
    }
    const digest = (algorithm: string, value: string) => createHash(algorithm).update(value).digest("hex");
    if (account && device.owner && !/^0+$/.test(device.owner) &&
        ![account.email, account.email.toLowerCase()].some((email) => digest("md5", email) === device.owner!.toLowerCase())) {
      throw new ConfigError("The device belongs to another TP-Link account.");
    }
    const login = async (params: object, operation: string) => {
      const { body } = await devicePost(host, "/", Buffer.from(JSON.stringify({ method: "login", params })),
        operation, timeout, { "Content-Type": "application/json" });
      return result(parseDeviceJson(body), operation);
    };
    const random = randomBytes(32);
    const register = decoded(registerReply, await login({
      sub_method: "pake_register",
      username: settings.user_hash_type === 1 ? digest("sha256", "admin").toUpperCase() : digest("md5", "admin"),
      user_random: random.toString("base64"),
      cipher_suites: [1],
      encryption: ["aes_128_ccm"],
      passcode_type: factory ? "default_userpw" : "userpw",
    }, "TPAP registration"), "TPAP registration");
    const attest = settings.dac === 1 && (factory || settings.pake.includes(5));
    let passcode = factory ? factoryPasscode(mac) : `${account!.email}/${account!.password}`;
    if (register.extra_crypt?.params != null && !(factory && attest)) {
      const format = z.object({ passwd_id: z.literal(2) }).safeParse(register.extra_crypt.params);
      if (register.extra_crypt.type !== "password_shadow" || !format.success) {
        throw new ConfigError("This firmware requests an unsupported TPAP password format.");
      }
      passcode = digest("sha1", factory ? passcode : account!.password);
    }
    const exchange = factoryExchange(passcode, random, register);
    const nonce = attest ? randomBytes(32) : undefined;
    const share = decoded(shareReply, await login({
      sub_method: "pake_share",
      user_share: exchange.clientShare.toString("base64"),
      user_confirm: exchange.clientConfirm.toString("base64"),
      ...(nonce ? { dac_nonce: nonce.toString("base64") } : {}),
    }, "TPAP confirmation"), "TPAP confirmation");
    const confirmation = Buffer.from(share.dev_confirm, "base64");
    if (confirmation.length !== exchange.deviceConfirm.length ||
      !timingSafeEqual(confirmation, exchange.deviceConfirm)) {
      throw new ConfigError("The device failed the TPAP password check.");
    }
    if (nonce) verifyDevice(share, exchange.sharedKey, nonce);
    return new TpapSession(host, timeout, new TpapCipher(exchange.sharedKey), share.stok, share.start_seq);
  }

  async query(method: string, params?: unknown): Promise<unknown> {
    if (this.sequence > 0xffffffff) throw new ConfigError("The TPAP session has expired.");
    const seq = this.sequence++;
    const request = this.cipher.encode(seq, Buffer.from(JSON.stringify({ method, params })));
    const { body } = await devicePost(this.host, `/stok=${this.token}/ds`, request,
      method, this.timeoutMs, { "Content-Type": "application/octet-stream" });
    return result(parseDeviceJson(this.cipher.decode(body, seq)), method);
  }
}
