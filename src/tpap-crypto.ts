import {
  createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, pbkdf2Sync, X509Certificate, verify,
} from "node:crypto";
import { p256 } from "@noble/curves/p256";
import { ConfigError } from "./errors.js";

const Point = p256.ProjectivePoint;
// RFC 9383 points for the P-256 SPAKE2+ ciphersuite.
const M = Point.fromHex("02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f");
const N = Point.fromHex("03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49");
const tagLength = 16;

const hash = (algorithm: string, bytes: Buffer | string) => createHash(algorithm).update(bytes).digest();
const bytes = (point: InstanceType<typeof Point>) => Buffer.from(point.toRawBytes(false));
const integer = (value: Uint8Array) => BigInt("0x" + Buffer.from(value).toString("hex"));
const scalar = (value: bigint) => Buffer.from(value.toString(16).padStart(64, "0"), "hex");
const b64 = (value: string) => Buffer.from(value, "base64");

function hkdf(input: Buffer, salt: string, info: string, length: number): Buffer {
  return Buffer.from(hkdfSync("sha256", input, salt, info, length));
}

function transcriptPart(value: Buffer): Buffer {
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(value.length));
  return Buffer.concat([size, value]);
}

/** Protocol-defined credential for the device's factory setup mode. */
export function factoryPasscode(mac: string): string {
  const address = Buffer.from(mac, "hex");
  const context = Buffer.from("GqY5o136oa4i6VprTlMW2DpVXxmfW8");
  const input = Buffer.concat([context, address.subarray(3), address.subarray(0, 3)]);
  return hkdf(input, "tp-kdf-salt-default-passcode", "tp-kdf-info-default-passcode", 32)
    .toString("hex").toUpperCase();
}

export function factoryExchange(
  passcode: string,
  random: Buffer,
  reply: { dev_random: string; dev_salt: string; dev_share: string; iterations: number },
) {
  try {
    const derived = pbkdf2Sync(passcode, b64(reply.dev_salt), reply.iterations, 80, "sha256");
    const w0 = integer(derived.subarray(0, 40)) % p256.CURVE.n;
    const w1 = integer(derived.subarray(40)) % p256.CURVE.n;
    const x = integer(p256.utils.randomPrivateKey());
    const client = Point.BASE.multiply(x).add(M.multiply(w0));
    const device = Point.fromHex(b64(reply.dev_share));
    const unmasked = device.subtract(N.multiply(w0));
    const clientShare = bytes(client);
    const deviceShare = bytes(device);
    const context = hash("sha256", Buffer.concat([Buffer.from("PAKE V1"), random, b64(reply.dev_random)]));
    const parts = [
      context, Buffer.alloc(0), Buffer.alloc(0), bytes(M), bytes(N), clientShare, deviceShare,
      bytes(unmasked.multiply(x)), bytes(unmasked.multiply(w1)), scalar(w0),
    ];
    const transcript = hash("sha256", Buffer.concat(parts.map(transcriptPart)));
    const keys = hkdf(transcript, "", "ConfirmationKeys", 64);
    return {
      clientShare,
      clientConfirm: createHmac("sha256", keys.subarray(0, 32)).update(deviceShare).digest(),
      deviceConfirm: createHmac("sha256", keys.subarray(32)).update(clientShare).digest(),
      sharedKey: hkdf(transcript, "", "SharedKey", 32),
    };
  } catch {
    throw new ConfigError("The plug returned invalid TPAP setup parameters.");
  }
}

export class TpapCipher {
  private readonly key: Buffer;
  private readonly iv: Buffer;
  constructor(secret: Buffer) {
    this.key = hkdf(secret, "tp-kdf-salt-aes128-key", "tp-kdf-info-aes128-key", 16);
    this.iv = hkdf(secret, "tp-kdf-salt-aes128-iv", "tp-kdf-info-aes128-iv", 12);
  }

  encode(sequence: number, body: Buffer): Buffer {
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32BE(sequence);
    const nonce = Buffer.concat([this.iv.subarray(0, 8), prefix]);
    const cipher = createCipheriv("aes-128-ccm", this.key, nonce, { authTagLength: tagLength });
    return Buffer.concat([prefix, cipher.update(body), cipher.final(), cipher.getAuthTag()]);
  }

  decode(body: Buffer, expected: number): Buffer {
    if (body.length < 4 + tagLength || body.readUInt32BE(0) !== expected) {
      throw new ConfigError("The plug returned an invalid TPAP response sequence.");
    }
    const nonce = Buffer.concat([this.iv.subarray(0, 8), body.subarray(0, 4)]);
    try {
      const cipher = createDecipheriv("aes-128-ccm", this.key, nonce, { authTagLength: tagLength });
      cipher.setAuthTag(body.subarray(-tagLength));
      return Buffer.concat([cipher.update(body.subarray(4, -tagLength)), cipher.final()]);
    } catch {
      throw new ConfigError("The TPAP reply failed its encryption check.");
    }
  }
}

// TP-Link public root certificate, also distributed by homebridge-kasa.
const rootPem = `-----BEGIN CERTIFICATE-----
MIICNzCCAdygAwIBAgIUNLD7w5j5WU/efCe8bqkfGSRGgLYwCgYIKoZIzj0EAwIw
ezEnMCUGA1UEAwweVFAtTElOSyBTWVNURU1TIERFVklDRSBST09UIENBMR0wGwYD
VQQKDBRUUC1MSU5LIFNZU1RFTVMgSU5DLjEPMA0GA1UEBwwGSXJ2aW5lMRMwEQYD
VQQIDApDYWxpZm9ybmlhMQswCQYDVQQGEwJVUzAgFw0yNDExMjIwMjU3NDhaGA8y
MDU0MTExNTAyNTc0OFowezEnMCUGA1UEAwweVFAtTElOSyBTWVNURU1TIERFVklD
RSBST09UIENBMR0wGwYDVQQKDBRUUC1MSU5LIFNZU1RFTVMgSU5DLjEPMA0GA1UE
BwwGSXJ2aW5lMRMwEQYDVQQIDApDYWxpZm9ybmlhMQswCQYDVQQGEwJVUzBZMBMG
ByqGSM49AgEGCCqGSM49AwEHA0IABLwo8H9H6BoJDvcoewi4wPrPryVXir4z4yXV
n29R5XCAcFfKk06pYPupG6pjaKOLKWXnaOdPZThDFxwGLo3urV2jPDA6MAsGA1Ud
DwQEAwIBhjAMBgNVHRMEBTADAQH/MB0GA1UdDgQWBBRivfUtiHYsZBOKo80uZEwk
XhBkdDAKBggqhkjOPQQDAgNJADBGAiEA+7j5jemtXcGYN0unH+9rjVhVAL7WrsOi
5rbc0IIvD6MCIQCZuGGssu4Ygt2V8Vr0QF2fO9wxfNB3aRRMYQ+6lMrLGA==
-----END CERTIFICATE-----`;

export function verifyDevice(
  reply: { dac_ca?: string; dac_ica?: string; dac_proof?: string },
  sharedKey: Buffer,
  nonce: Buffer,
): void {
  const certificate = (value: string) =>
    new X509Certificate(value.startsWith("-----") ? value : b64(value));
  try {
    if (!reply.dac_ca || !reply.dac_proof) throw new ConfigError("Invalid device certificate.");
    const root = certificate(rootPem);
    const device = certificate(reply.dac_ca);
    const issuer = reply.dac_ica ? certificate(reply.dac_ica) : root;
    const now = Date.now();
    if (![device, issuer, root].every((cert) =>
      now >= Date.parse(cert.validFrom) && now <= Date.parse(cert.validTo)
    )) throw new ConfigError("Invalid device certificate.");
    if (!issuer.ca || !device.checkIssued(issuer) || !device.verify(issuer.publicKey)) throw new ConfigError("Invalid device certificate.");
    if (reply.dac_ica && (!issuer.checkIssued(root) || !issuer.verify(root.publicKey))) throw new ConfigError("Invalid device certificate.");
    if (!verify("sha256", Buffer.concat([sharedKey, nonce]), device.publicKey, b64(reply.dac_proof))) {
      throw new ConfigError("Invalid device certificate.");
    }
  } catch {
    throw new ConfigError("The plug could not prove its TP-Link device certificate.");
  }
}
