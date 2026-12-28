import { generateKeyPairSync, randomBytes } from "node:crypto";
import { crc32 } from "node:zlib";
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { isIPv4 } from "node:net";
import { z } from "zod";
import { ConfigError, NetworkError, TimeoutError, UsageError } from "./errors.js";

const scheme = z.object({ encrypt_type: z.string(), http_port: z.number().int().min(1).max(65535),
  is_support_https: z.boolean().optional(), lv: z.number().optional() });
export const tpapOptions = z.object({
  tls: z.number().int(), dac: z.number().int().default(0), pake: z.array(z.number().int()),
  port: z.number().int().min(0).max(65535).optional(), user_hash_type: z.number().int().optional(),
});
const advertised = z.object({
  device_type: z.string().regex(/^(?:SMART\.KASA|IOT\.SMART)/), device_model: z.string(),
  factory_default: z.boolean().optional(), mac: z.string(), owner: z.string().optional(),
  mgt_encrypt_schm: scheme, tpap: tpapOptions.optional(),
});
const tdpReply = z.object({ error_code: z.literal(0), result: advertised });
const legacy = z.object({ system: z.object({ get_sysinfo: z.object({
  mac: z.string(), model: z.string(), alias: z.string().optional(), relay_state: z.number().optional(),
  type: z.string().optional(), mic_type: z.string().optional(),
}) }) });

export type Advertisement = {
  mac: string;
  address: string;
  model: string;
  deviceType?: string;
  factory?: boolean;
  owner?: string;
  name?: string;
  protocol: string;
  port: number;
  tls?: boolean;
  version?: number;
  tpap?: z.infer<typeof tpapOptions>;
};
const tdpProbe = Buffer.from("020000010000000000000000463cb5d3", "hex");
const xorProbe = Buffer.from(JSON.stringify({ system: { get_sysinfo: {} } }));
const protocolPriority = new Map([["XOR", 1], ["AES", 2], ["KLAP", 3], ["TPAP", 4]]);

export function normalizeMac(value: string): string {
  const mac = value.replace(/[:-]/g, "").toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(mac)) throw new UsageError("Enter the device’s full MAC address.");
  return mac;
}

export function macAddress(value: string): string {
  return normalizeMac(value).toLowerCase().match(/.{2}/g)!.join(":");
}

export function privateAddress(host: string): boolean {
  if (!isIPv4(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function localHost(host: string): string {
  if (!privateAddress(host)) throw new UsageError("The device address must be a private IPv4 address.");
  return host;
}

export function xorData(source: Buffer, decrypt = false): Buffer {
  const output = Buffer.alloc(source.length);
  let key = 171;
  for (let index = 0; index < source.length; index++) {
    const value = source[index]!;
    output[index] = key ^ value;
    key = decrypt ? value : output[index]!;
  }
  return output;
}

function readPacket(packet: Buffer, port: number, address: string): Advertisement | undefined {
  try {
    if (port === 9999) {
      const parsed = legacy.safeParse(JSON.parse(xorData(packet, true).toString("utf8")));
      if (!parsed.success) return;
      const info = parsed.data.system.get_sysinfo;
      const deviceType = info.mic_type ?? info.type ?? "";
      if (!/^IOT\.SMART/.test(deviceType)) return;
      return { mac: macAddress(info.mac), address, model: info.model, name: info.alias,
        deviceType, protocol: "XOR", port: 9999 };
    }
    if (![20002, 20004].includes(port) || packet.length < 17) return;
    const parsed = tdpReply.safeParse(JSON.parse(packet.subarray(16).toString("utf8")));
    if (!parsed.success) return;
    const info = parsed.data.result;
    const scheme = info.mgt_encrypt_schm;
    return {
      mac: macAddress(info.mac), address, model: info.device_model, factory: info.factory_default,
      deviceType: info.device_type, protocol: scheme.encrypt_type, port: scheme.http_port, version: scheme.lv,
      owner: info.owner, tpap: info.tpap, tls: scheme.is_support_https,
    };
  } catch {
    // An unrelated service can answer a broadcast. Accept only a valid Kasa advertisement.
  }
}

/** Send a discovery probe with a disposable RSA public key, as used by TP-Link discovery. */
export function discoveryPacket(): Buffer {
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicPem = publicKey.export({ type: "spki", format: "pem" });
  const body = Buffer.from(JSON.stringify({ params: { rsa_key: publicPem } }));
  const head = Buffer.alloc(16);
  head.writeUInt8(2, 0);
  head.writeUInt16BE(1, 2);
  head.writeUInt16BE(body.length, 4);
  head.writeUInt8(17, 6);
  randomBytes(4).copy(head, 8);
  head.writeUInt32BE(0x5a6b7c8d, 12);
  const message = Buffer.concat([head, body]);
  message.writeUInt32BE(crc32(message), 12);
  return message;
}

export function discoverKasa(
  addresses: readonly string[] = [],
  timeoutMs = 1400,
  broadcast = true,
  packet: Buffer = tdpProbe,
): Promise<Advertisement[]> {
  const targets = new Set(addresses.map(localHost));
  if (broadcast) {
    for (const entry of Object.values(networkInterfaces()).flat()) {
      if (!entry || entry.internal || entry.family !== "IPv4" || !privateAddress(entry.address)) continue;
      const mask = entry.netmask.split(".").map(Number);
      const host = entry.address.split(".").map(Number);
      targets.add(host.map((value, index) => value | (255 ^ mask[index]!)).join("."));
    }
  }
  if (!targets.size) return Promise.resolve([]);
  const rsaProbe = packet === tdpProbe ? discoveryPacket() : packet;
  return new Promise((resolve, reject) => {
    const socket = createSocket("udp4");
    const devices = new Map<string, Advertisement>();
    const operation = "Look for Kasa devices";
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => finish(), timeoutMs);
    function finish(error?: Error) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearTimeout(retry);
      try { socket.close(); } catch { /* The socket may not have bound. */ }
      if (error) reject(error);
      else resolve([...devices.values()]);
    }
    socket.on("error", (cause) => finish(new NetworkError({ operation, host: "local network", cause })));
    socket.on("message", (message, from) => {
      if (closed || !privateAddress(from.address) || (!broadcast && !targets.has(from.address))) return;
      const device = readPacket(message, from.port, from.address);
      if (!device) return;
      const previous = devices.get(device.mac);
      const priority = protocolPriority.get(device.protocol) ?? 2;
      if (!previous || priority > (protocolPriority.get(previous.protocol) ?? 2) ||
          (previous.protocol === device.protocol && !previous.tpap && device.tpap)) {
        devices.set(device.mac, device);
      }
      if (!broadcast && targets.size === 1 && device.protocol === "TPAP" && device.tpap) finish();
    });
    function sendProbes() {
      if (closed) return;
      try {
        for (const target of targets) {
          socket.send(rsaProbe, 20002, target, () => {});
          socket.send(rsaProbe, 20004, target, () => {});
          if (packet === tdpProbe) {
            socket.send(packet, 20002, target, () => {});
            socket.send(xorData(xorProbe), 9999, target, () => {});
          }
        }
      } catch (cause) {
        finish(new NetworkError({ operation, host: "local network", cause }));
      }
    }
    socket.bind(0, "0.0.0.0", () => {
      if (closed) return;
      try {
        if (broadcast) socket.setBroadcast(true);
        sendProbes();
        if (!closed && timeoutMs >= 1200 && packet === tdpProbe) retry = setTimeout(sendProbes, 600);
      } catch (cause) {
        finish(new NetworkError({ operation, host: "local network", cause }));
      }
    });
  });
}

export async function factoryAdvertisement(host: string, timeoutMs: number): Promise<Advertisement> {
  const [device] = await discoverKasa([host], timeoutMs, false);
  if (!device) throw new TimeoutError({ operation: "Discover the setup plug", timeoutMs });
  const tpap = device.protocol === "TPAP" && device.tpap?.tls === 0 && device.tpap.pake.includes(0);
  const klap = device.protocol === "KLAP" && !device.tls;
  if (!device.factory || !/^(EP25|KS225)(?:\(|$)/.test(device.model) ||
      device.port !== 80 || !(tpap || klap)) {
    throw new ConfigError("The device did not answer as a factory EP25 or KS225 with supported setup.");
  }
  return device;
}
