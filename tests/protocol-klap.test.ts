import { describe, expect, it } from "vitest";
import { KlapCipher, klapProofs } from "../src/client-klap.js";

const account = { email: "vector@example.test", password: "fixture-passphrase" };
const clientSeed = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");
const deviceSeed = Buffer.from("101112131415161718191a1b1c1d1e1f", "hex");
const plaintext = '{"method":"get_device_info"}';

// Fixed outputs from python-kasa for both versions.
describe("KLAP protocol vectors", () => {
  it.each([
    {
      version: 1 as const,
      auth: "355a837c894fa2d1da1a1bd8ea775afa",
      expected: "24989b40ea85df67ea6ea9b18c91e2da0ee8234219b7577642e4dcb9826f11f7",
      proof: "4a6d124464592cc7da4764e790e01739246fa80f4cd3aad0e86271f85e99409a",
      sequence: 1208738226,
      packet: "8b70697883912666e7f38ae007e74c144f80978f4fd83155970db1fa6ef51966fea42f8c2c04cae2512b249f2b8daf95375618777be657e874ef000db32d0134",
    },
    {
      version: 2 as const,
      auth: "582023759774d0ce96ece54d3e4056ba53341a85df929e2ac5bf594775cce880",
      expected: "7d7c9c5d7fb423c35bf569a0d6ab1675a6b9a35744aabea716d9f994cd28bed4",
      proof: "bebe60d4a364ffad09eca7e8f7e7d4b84da42a53d8f8038592c3ca7cd3a6d5fe",
      sequence: -1660452438,
      packet: "cd7af162b2d68abb2ce9a8818d9e0bbf1bf2a199a6f8a80585475198df543c338604d4684e215afb4df50132aef830edcb03133bd2a836bbc65af1d04b0e123b",
    },
  ])("authenticates and exchanges signed AES-CBC packets for v$version", (vector) => {
    const exchange = klapProofs(vector.version, account, clientSeed, deviceSeed);
    expect(exchange.auth.toString("hex")).toBe(vector.auth);
    expect(exchange.expected.toString("hex")).toBe(vector.expected);
    expect(exchange.proof.toString("hex")).toBe(vector.proof);
    const cipher = new KlapCipher(clientSeed, deviceSeed, exchange.auth);
    const body = Buffer.from(vector.packet, "hex");
    expect(cipher.encode(plaintext)).toEqual({ sequence: vector.sequence, body });
    expect(cipher.decode(body, vector.sequence).toString()).toBe(plaintext);
    expect(() => cipher.decode(body, vector.sequence + 1)).toThrow("encryption check");
    body[0] ^= 1;
    expect(() => cipher.decode(body, vector.sequence)).toThrow("encryption check");
  });
});
