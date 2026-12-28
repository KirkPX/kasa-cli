import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { devicePost, parseDeviceJson } from "./client-local-http.js";
import type { KasaAccount } from "./client-cloud.js";
import { ConfigError } from "./errors.js";
import { localHost, type Advertisement } from "./kasa-discovery.js";

const digest = (name: string, ...parts: (Buffer | string)[]) => {
  const hash = createHash(name);
  for (const part of parts) hash.update(part);
  return hash.digest();
};
const sha256 = (...parts: (Buffer | string)[]) => digest("sha256", ...parts);
const reply = z.object({ error_code: z.number().int(), result: z.unknown().optional() });

export function klapProofs(mode: 1 | 2, account: KasaAccount, clientSeed: Buffer, deviceSeed: Buffer) {
  const auth = mode === 2 ? sha256(digest("sha1", account.email), digest("sha1", account.password))
    : digest("md5", digest("md5", account.email), digest("md5", account.password));
  const expected = mode === 2 ? sha256(clientSeed, deviceSeed, auth) : sha256(clientSeed, auth);
  const proof = mode === 2 ? sha256(deviceSeed, clientSeed, auth) : sha256(deviceSeed, auth);
  return { auth, expected, proof };
}

export class KlapCipher {
  private readonly key: Buffer;
  private readonly iv: Buffer;
  private readonly signing: Buffer;
  private sequence: number;

  constructor(clientSeed: Buffer, deviceSeed: Buffer, auth: Buffer) {
    const seeds = [clientSeed, deviceSeed, auth];
    const derivedIv = sha256("iv", ...seeds);
    this.key = sha256("lsk", ...seeds).subarray(0, 16);
    this.iv = derivedIv.subarray(0, 12);
    this.sequence = derivedIv.readInt32BE(28);
    this.signing = sha256("ldk", ...seeds).subarray(0, 28);
  }

  encode(plaintext: string): { sequence: number; body: Buffer } {
    if (this.sequence === 0x7fffffff) throw new ConfigError("The KLAP session has expired.");
    this.sequence++;
    const sequence = Buffer.alloc(4);
    sequence.writeInt32BE(this.sequence);
    const cipher = createCipheriv("aes-128-cbc", this.key, Buffer.concat([this.iv, sequence]));
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return { sequence: this.sequence, body: Buffer.concat([sha256(this.signing, sequence, encrypted), encrypted]) };
  }

  decode(body: Buffer, requestSequence: number): Buffer {
    const sequence = Buffer.alloc(4);
    sequence.writeInt32BE(requestSequence);
    const signature = body.subarray(0, 32);
    if (body.length < 48 || (body.length - 32) % 16 ||
      !timingSafeEqual(signature, sha256(this.signing, sequence, body.subarray(32)))) {
      throw new ConfigError("The KLAP reply failed its encryption check.");
    }
    const decipher = createDecipheriv("aes-128-cbc", this.key, Buffer.concat([this.iv, sequence]));
    return Buffer.concat([decipher.update(body.subarray(32)), decipher.final()]);
  }
}

export class KlapSession {
  private constructor(
    private readonly host: string,
    private readonly cookie: string,
    private readonly timeout: number,
    private readonly cipher: KlapCipher,
  ) {}

  static async connect(device: Advertisement, account: KasaAccount, timeout: number,
    factoryPassword?: string): Promise<KlapSession> {
    if (device.tls || device.port !== 80) throw new ConfigError("Unsupported KLAP connection.");
    const host = localHost(device.address);
    if (device.owner && !/^0+$/.test(device.owner) &&
        ![account.email, account.email.toLowerCase()].some((email) =>
          digest("md5", email).toString("hex") === device.owner!.toLowerCase())) {
      throw new ConfigError("The device belongs to another TP-Link account.");
    }
    const mode = device.version;
    if (mode !== undefined && mode !== 1 && mode !== 2) throw new ConfigError("Unsupported KLAP version.");
    const clientSeed = randomBytes(16);
    const { body, headers } = await devicePost(host, "/app/handshake1", clientSeed,
      "Start KLAP sign-in", timeout, { "Content-Type": "application/octet-stream" });
    const deviceSeed = body.subarray(0, 16);
    if (body.length !== 48) throw new ConfigError("The device returned an invalid KLAP challenge.");
    const versions: readonly (1 | 2)[] = mode === undefined ? [1, 2] : [mode];
    const credentials = [account];
    if (device.factory) {
      credentials.push({ email: "", password: "" });
      if (factoryPassword) credentials.push({ email: account.email.trim().toLowerCase(), password: factoryPassword });
    }
    const exchange = credentials.flatMap((candidate) =>
      versions.map((version) => klapProofs(version, candidate, clientSeed, deviceSeed)))
      .find(({ expected }) => timingSafeEqual(expected, body.subarray(16)));
    if (!exchange) {
      throw new ConfigError("The device rejected the saved TP-Link account for local control.");
    }
    const cookie = headers.getSetCookie().map((value) => value.split(";")[0]!).find((value) =>
      /^TP_SESSIONID=[A-Za-z0-9._-]+$/.test(value)) ?? "";
    await devicePost(host, "/app/handshake2", exchange.proof, "Confirm KLAP sign-in", timeout, {
      "Content-Type": "application/octet-stream", ...(cookie ? { Cookie: cookie } : {}),
    });
    return new KlapSession(host, cookie, timeout, new KlapCipher(clientSeed, deviceSeed, exchange.auth));
  }

  async query(method: string, params?: unknown): Promise<unknown> {
    const plaintext = JSON.stringify({ method, params, request_time_milis: Date.now() });
    const request = this.cipher.encode(plaintext);
    const { body } = await devicePost(this.host, `/app/request?seq=${request.sequence}`, request.body,
      method, this.timeout, { "Content-Type": "application/octet-stream",
        ...(this.cookie ? { Cookie: this.cookie } : {}) });
    const plain = this.cipher.decode(body, request.sequence);
    const parsed = reply.safeParse(parseDeviceJson(plain));
    if (!parsed.success) throw new ConfigError("The device returned an invalid KLAP reply.");
    if (parsed.data.error_code !== 0) {
      throw new ConfigError(`The device refused ${method} (code ${parsed.data.error_code}).`);
    }
    return parsed.data.result;
  }
}
