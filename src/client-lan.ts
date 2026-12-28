import { createConnection } from "node:net";
import { z } from "zod";
import type { KasaAccount } from "./client-cloud.js";
import { AesSession } from "./client-aes.js";
import { KlapSession } from "./client-klap.js";
import { SetupClient, TpapSession } from "./client-tpap.js";
import { ConfigError, NetworkError, TimeoutError } from "./errors.js";
import { macAddress, localHost, xorData, type Advertisement } from "./kasa-discovery.js";
import { parseDeviceJson } from "./client-local-http.js";

const modernInfo = z.object({
  mac: z.string(), nickname: z.string().optional(), ssid: z.string().optional(), device_on: z.boolean().optional(),
});
const legacyInfo = z.object({ system: z.object({
  get_sysinfo: z.object({ mac: z.string(), alias: z.string().optional(), ssid: z.string().optional(),
    relay_state: z.number().optional(), light_state: z.object({ on_off: z.number() }).optional() }),
}) });
const legacyPower = z.object({ system: z.object({ set_relay_state: z.object({ err_code: z.literal(0) }) }) });
export type LocalState = { on: boolean | null; network: string | null; name?: string };

type LegacyCall = (method: string, params?: unknown, legacy?: LegacyRpc) => Promise<unknown>;
const wifiScan = z.object({ ap_list: z.array(z.object({
  ssid: z.string(), key_type: z.number().int().optional(), rssi: z.number().int().optional(),
})) });

export async function scanLegacyWifi(rpc: LegacyCall) {
  let module = "netif";
  const scan = () => rpc("get_scaninfo", undefined, { module, method: "get_scaninfo", params: { refresh: 1 } });
  const reply = await scan().catch((error: unknown) => {
    if (!(error instanceof LegacyCommandError) || ![-1, -2].includes(error.code)) throw error;
    module = "smartlife.iot.common.softaponboarding";
    return scan();
  });
  const result = wifiScan.safeParse(reply);
  if (!result.success) throw new ConfigError("The device returned invalid Wi-Fi scan data.");
  return { module, networks: result.data.ap_list };
}

export async function joinLegacyWifi(rpc: LegacyCall, ssid: string, password: string): Promise<"accepted" | "unconfirmed"> {
  const { module } = await scanLegacyWifi(rpc);
  try {
    await rpc("set_stainfo", undefined, { module, method: "set_stainfo", params: { ssid, password, key_type: 3 } });
    return "accepted";
  } catch (error) {
    if (error instanceof NetworkError || error instanceof TimeoutError) return "unconfirmed";
    throw error;
  }
}

type Session = { query(method: string, params?: unknown): Promise<unknown> };
export class LegacyCommandError extends ConfigError {
  constructor(readonly code: number, method: string) {
    super(`The device did not accept ${method} (code ${code}).`);
  }
}

export type LegacyRpc = {
  module: string; method: string; params?: object; childId?: string;
  strip?: { module: string; method: string };
};

export function legacyTarget(legacy: LegacyRpc, model: string): LegacyRpc {
  return legacy.strip && /^KL430\b/i.test(model) ? { ...legacy, ...legacy.strip } : legacy;
}

export function legacyPayload({ module, method, params, childId }: LegacyRpc): object {
  return {
    ...(childId ? { context: { child_ids: [childId] } } : {}),
    [module]: { [method]: params ?? {} },
  };
}

const childPage = z.object({
  start_index: z.number().int().nonnegative(), sum: z.number().int().min(0).max(256),
  child_device_list: z.array(z.object({ device_id: z.string().min(1) })),
});
const childReply = z.object({ responseData: z.object({ error_code: z.literal(0), result: z.unknown().optional() }) });

export async function verifyChild(parent: Session, id: string): Promise<Session> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new ConfigError("Enter one valid child device ID.");
  let total: number | undefined;
  const seen = new Set<string>();
  for (let index = 0; index <= 256;) {
    const response = await parent.query("get_child_device_list", { start_index: index });
    const page = childPage.safeParse(response);
    if (!page.success || page.data.start_index !== index || (total !== undefined && page.data.sum !== total)) break;
    total = page.data.sum;
    for (const child of page.data.child_device_list) {
      if (seen.has(child.device_id)) throw new ConfigError("The hub listed a child device more than once.");
      seen.add(child.device_id);
    }
    index += page.data.child_device_list.length;
    if (index === total) {
      if (!seen.has(id)) throw new ConfigError("That child device was not found on this hub.");
      return {
        async query(method, params) {
          const result = await parent.query("control_child", { device_id: id,
            requestData: { method, params: params ?? {} } });
          const parsed = childReply.safeParse(result);
          if (!parsed.success) throw new ConfigError("The child device rejected the request or returned an invalid reply.");
          return parsed.data.responseData.result;
        },
      };
    }
    if (!page.data.child_device_list.length || index > total) break;
  }
  throw new ConfigError("The hub did not return a complete child device list.");
}

function xorRequest(device: Advertisement, timeoutMs: number, payload: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const host = localHost(device.address);
    const operation = "Contact the Kasa device";
    const socket = createConnection({ host, port: device.port });
    const ciphertext = xorData(Buffer.from(JSON.stringify(payload)));
    const header = Buffer.alloc(4);
    header.writeUInt32BE(ciphertext.length);
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => close(new TimeoutError({ operation, timeoutMs })), timeoutMs);
    function close(error?: Error, data?: unknown) {
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(data);
    }
    socket.once("connect", () => socket.write(Buffer.concat([header, ciphertext])));
    socket.once("error", (cause) => close(new NetworkError({ operation, host, cause })));
    socket.once("end", () => close(new ConfigError("The device closed an incomplete XOR reply.")));
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const size = buffer.readUInt32BE();
      if (size === 0 || size > 1024 * 1024 || buffer.length > size + 4) {
        close(new ConfigError("The device returned an invalid XOR reply length."));
        return;
      }
      if (buffer.length !== size + 4) return;
      try {
        const reply = parseDeviceJson(xorData(buffer.subarray(4), true));
        close(undefined, reply);
      } catch (error) {
        close(error as Error);
      }
    });
  });
}

function text64(value?: string): string | undefined {
  if (!value) return;
  const raw = Buffer.from(value, "base64");
  const text = raw.toString("utf8");
  return raw.toString("base64") === value && !text.includes("\uFFFD") ? text : value;
}

export class KasaLan {
  private constructor(
    private readonly device: Advertisement,
    private readonly timeout: number,
    private readonly session?: Session,
  ) {}

  static async connect(device: Advertisement, account?: KasaAccount, timeout = 2500): Promise<KasaLan> {
    if (device.protocol === "XOR") return new KasaLan(device, timeout);
    if (device.factory) throw new ConfigError("The device is in setup mode.");
    if (!account) throw new ConfigError("Sign in to read this device locally.");
    if (device.protocol === "AES") return new KasaLan(device, timeout, await AesSession.connect(device, account, timeout));
    if (device.protocol === "KLAP") return new KasaLan(device, timeout, await KlapSession.connect(device, account, timeout));
    if (device.protocol === "TPAP") return new KasaLan(device, timeout, await TpapSession.connect(device, timeout, account));
    throw new ConfigError("The device uses a local protocol this CLI does not support.");
  }

  async read(): Promise<LocalState> {
    if (this.session) {
      const info = modernInfo.safeParse(await this.session.query("get_device_info"));
      if (!info.success) throw new ConfigError("The device returned invalid local status.");
      this.checkIdentity(info.data.mac);
      return { on: info.data.device_on ?? null, network: text64(info.data.ssid) ?? null,
        name: text64(info.data.nickname) };
    }
    const info = legacyInfo.safeParse(await xorRequest(this.device, this.timeout, { system: { get_sysinfo: {} } }));
    if (!info.success) throw new ConfigError("The device returned invalid local status.");
    const data = info.data.system.get_sysinfo;
    this.checkIdentity(data.mac);
    const power = data.relay_state ?? data.light_state?.on_off;
    return { on: power === 0 ? false : power === 1 ? true : null,
      network: data.ssid ?? null, name: data.alias };
  }

  async setPower(on: boolean): Promise<void> {
    if (this.session) {
      await this.session.query("set_device_info", { device_on: on });
      return;
    }
    if (/BULB|LIGHT/.test(this.device.deviceType ?? "") || /^KL430\b/i.test(this.device.model)) {
      await this.rpc("set_device_info", undefined, {
        module: "smartlife.iot.smartbulb.lightingservice", method: "transition_light_state",
        strip: { module: "smartlife.iot.lightStrip", method: "set_light_state" },
        params: { on_off: on ? 1 : 0 },
      });
      return;
    }
    const response = await xorRequest(this.device, this.timeout, { system: { set_relay_state: { state: on ? 1 : 0 } } });
    if (!legacyPower.safeParse(response).success) throw new ConfigError("The device refused the power change.");
  }

  async moveWiFi(name: string, password: string, account?: KasaAccount): Promise<"accepted" | "unconfirmed"> {
    if (!this.session) return joinLegacyWifi(this.rpc.bind(this), name, password);
    if (!account) throw new ConfigError("Sign in before moving a modern Kasa device to another network.");
    return new SetupClient(this.session).join(name, password, account);
  }

  async scanWiFi() {
    if (this.session) return new SetupClient(this.session).scan();
    return (await scanLegacyWifi(this.rpc.bind(this))).networks;
  }

  async rpc(method: string, params?: unknown, legacy?: LegacyRpc): Promise<unknown> {
    if (this.session) return this.session.query(method, params);
    if (!legacy) throw new ConfigError("This operation has no legacy device equivalent.");
    const command = legacyTarget(legacy, this.device.model);
    const response = await xorRequest(this.device, this.timeout, legacyPayload(command));
    const envelope = z.record(z.string(), z.record(z.string(), z.unknown())).safeParse(response);
    const data = envelope.success ? envelope.data[command.module]?.[command.method] : undefined;
    const parsed = z.object({ err_code: z.number().int() }).passthrough().safeParse(data);
    if (!parsed.success) throw new ConfigError(`The device returned an invalid reply to ${command.method}.`);
    if (parsed.data.err_code !== 0) throw new LegacyCommandError(parsed.data.err_code, command.method);
    return parsed.data;
  }

  async child(id: string): Promise<Session> {
    if (!this.session) throw new ConfigError("Use the outlets commands to select a child on a legacy strip.");
    return verifyChild(this.session, id);
  }

  private checkIdentity(address: string): void {
    if (macAddress(address) !== this.device.mac) throw new ConfigError("A different device answered at that address.");
  }
}
