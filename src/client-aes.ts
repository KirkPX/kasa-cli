import { constants, createCipheriv, createDecipheriv, createHash, generateKeyPairSync, privateDecrypt, type KeyObject } from "node:crypto";
import { z } from "zod";
import type { KasaAccount } from "./client-cloud.js";
import { devicePost, parseDeviceJson } from "./client-local-http.js";
import { ConfigError } from "./errors.js";
import { localHost, type Advertisement } from "./kasa-discovery.js";

const envelope = z.object({ error_code: z.number().int(), result: z.unknown().optional() });
const encrypted = z.string().min(4).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const handshakeReply = z.object({ key: encrypted });
const passthroughReply = z.object({ response: encrypted });
const loginReply = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/) });
const headers = { "Content-Type": "application/json", Accept: "application/json", requestByApp: "true" };

function digest(algorithm: string, value: string) {
  return createHash(algorithm).update(value).digest("hex");
}

export function aesLoginParams(account: KasaAccount, version?: number) {
  const encode = (text: string) => Buffer.from(text).toString("base64");
  const username = encode(digest("sha1", account.email));
  return version === 2 ? { username, password2: encode(digest("sha1", account.password)) }
    : { username, password: encode(account.password) };
}

function aesResult(value: unknown, operation: string) {
  const reply = envelope.safeParse(value);
  if (!reply.success) throw new ConfigError(`The device sent an invalid AES reply to ${operation}.`);
  if (reply.data.error_code !== 0) {
    throw new ConfigError(`The device refused ${operation} (device code ${reply.data.error_code}).`);
  }
  return reply.data.result;
}

export class AesCipher {
  private readonly key: Buffer;
  private readonly iv: Buffer;

  static fromHandshake(value: string, privateKey: KeyObject) {
    const wrapped = Buffer.from(value, "base64");
    if (wrapped.length !== 128) throw new ConfigError("The device sent an invalid AES handshake key.");
    try {
      const secret = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, wrapped);
      return new AesCipher(secret);
    } catch {
      throw new ConfigError("The device sent an invalid AES handshake key.");
    }
  }

  constructor(secret: Buffer) {
    if (secret.length !== 32) throw new ConfigError("The device sent an invalid AES session key.");
    this.key = secret.subarray(0, 16);
    this.iv = secret.subarray(16);
  }

  encode(value: object): string {
    const cipher = createCipheriv("aes-128-cbc", this.key, this.iv);
    return Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString("base64");
  }

  decode(value: string): unknown {
    let plaintext: Buffer;
    try {
      const cipher = createDecipheriv("aes-128-cbc", this.key, this.iv);
      plaintext = Buffer.concat([cipher.update(Buffer.from(value, "base64")), cipher.final()]);
    } catch {
      throw new ConfigError("Could not decrypt the device's AES reply.");
    }
    return parseDeviceJson(plaintext);
  }
}

export class AesSession {
  private token?: string;

  private constructor(private readonly host: string, private readonly timeout: number,
    private readonly cipher: AesCipher, private readonly cookie?: string) {}

  static async connect(device: Advertisement, account: KasaAccount, timeout: number): Promise<AesSession> {
    if (device.tls || (device.version !== undefined && device.version !== 1 && device.version !== 2)) {
      throw new ConfigError("This device uses an unsupported AES connection.");
    }
    if (device.owner && !/^0+$/.test(device.owner) &&
        ![account.email, account.email.toLowerCase()].some((email) => digest("md5", email) === device.owner!.toLowerCase())) {
      throw new ConfigError("The device belongs to another TP-Link account.");
    }
    const host = `${localHost(device.address)}:${device.port}`;
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 1024 });
    const publicDer = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const key = `-----BEGIN PUBLIC KEY-----\n${publicDer}\n-----END PUBLIC KEY-----\n`;
    const request = Buffer.from(JSON.stringify({ method: "handshake", params: { key } }));
    const reply = await devicePost(host, "/app", request, "Start AES sign-in", timeout, headers);
    const handshake = handshakeReply.safeParse(aesResult(parseDeviceJson(reply.body), "AES sign-in"));
    if (!handshake.success) throw new ConfigError("The device sent an invalid AES handshake.");
    const cookies = reply.headers.getSetCookie().map((value) => value.split(";", 1)[0]!);
    const cookie = cookies.find((value) => /^TP_SESSIONID=[A-Za-z0-9_=-]+$/.test(value))
      ?? cookies.find((value) => /^SESSIONID=[A-Za-z0-9_=-]+$/.test(value))?.replace(/^SESSIONID=/, "TP_SESSIONID=");
    const session = new AesSession(host, timeout, AesCipher.fromHandshake(handshake.data.key, privateKey), cookie);
    const login = loginReply.safeParse(await session.exchange({
      method: "login_device", params: aesLoginParams(account, device.version), request_time_milis: Date.now(),
    }, "AES login"));
    if (!login.success) throw new ConfigError("The device sent an invalid AES login reply.");
    session.token = login.data.token;
    return session;
  }

  private async exchange(request: object, operation: string): Promise<unknown> {
    const path = this.token ? `/app?token=${this.token}` : "/app";
    const message = { method: "securePassthrough", params: { request: this.cipher.encode(request) } };
    const { body } = await devicePost(this.host, path, Buffer.from(JSON.stringify(message)), operation,
      this.timeout, { ...headers, ...(this.cookie ? { Cookie: this.cookie } : {}) });
    const reply = passthroughReply.safeParse(aesResult(parseDeviceJson(body), operation));
    if (!reply.success) throw new ConfigError("The device sent an invalid encrypted AES reply.");
    return aesResult(this.cipher.decode(reply.data.response), operation);
  }

  query(method: string, params?: unknown): Promise<unknown> {
    return this.exchange({ method, params, request_time_milis: Date.now() }, method);
  }
}
