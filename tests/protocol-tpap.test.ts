import { describe, expect, it, vi } from "vitest";
import { p256 } from "@noble/curves/p256";
import { factoryExchange, factoryPasscode, TpapCipher } from "../src/tpap-crypto.js";

const factorySecret = "8F1FA6A03EB8233E53124450445064ED9530F32D16514EC2D135D20157AB0975";
const accountSecret = "vector@example.test/fixture-passphrase";
const payload = Buffer.from('{"method":"get_device_info"}');
const sequence = 0x01020304;
const series = (start: number, length: number) => Buffer.from(Array.from({ length }, (_, i) => start + i));

// Fixed outputs from the Python TPAP reference, with fixed client and device scalars.
describe("TPAP protocol vectors", () => {
  it("derives the factory passcode from a fixture MAC", () => {
    expect(factoryPasscode("001122334455")).toBe(factorySecret);
  });

  it.each([
    {
      name: "account-bound",
      passcode: accountSecret,
      devShare: "A/plhM7cfT4/ZNGFUoxWJ4JL5+kTbZnq30nAUHc74AoE",
      share: "04a8691fa8d4cbace6683f521144fec9f3e3d262d7a9e8b5b301b70441640338dd741e09725e685145cfe207b5c01ef8c269056f44f22a7da856cf714025248650",
      clientProof: "9ab590d8cea46c6e6bc8209a6c11c571d08fb681f74f4b5966dc680db07009e7",
      deviceProof: "1434f440bb0242ef9ead69d0c582984dab785cfe6f73e05018134a43e25ddee2",
      key: "4cd356ca1d4c28ca1ab7548695eec61dfd06a73776b0196b866aa3d206dc6dc3",
      packet: "0102030472e961c78192b126b9b7ee33208c0d7326b7c1eb5f62076b6753d1f502feb79ba31abbbee5a1cb5765c4479e",
    },
    {
      name: "factory",
      passcode: factorySecret,
      devShare: "AmHolcpH3CWw1c5X1mJWthcGzdWq0wfYGi/cJcQ6aTO0",
      share: "04bc95214143c4cd38eac051361c1224cfa3b6d476e7e106befd23671eecccf8fae27be1a515b3c945ad43e12ed8a3e60280817797eed4e5c19390426ca7c7414f",
      clientProof: "02692b0e696ea0f572b18c6b93496489e91e88d7e0119543e5c20980cf35ba59",
      deviceProof: "8368e7e0fa4b69294eaef4b83e410f7f3fbdf53036af546cb5ba95aa90e889db",
      key: "af014680fbdcd4d4e7a660ab25f6da087030fe9262c4f419bb87ac5f7d8aa8e1",
      packet: "010203047a3ae8cc3dbc4507efa86b25e5b63cc46296c9d3156d07d0c3d4a89d25d6128136b2f4d0372a319bb1dffb90",
    },
  ])("authenticates and exchanges AES-CCM packets in $name mode", (vector) => {
    const scalar = Buffer.alloc(32);
    scalar[31] = 7;
    const random = vi.spyOn(p256.utils, "randomPrivateKey").mockReturnValue(scalar);
    try {
      const exchange = factoryExchange(vector.passcode, series(0, 32), {
        dev_random: series(32, 32).toString("base64"),
        dev_salt: series(64, 16).toString("base64"),
        dev_share: vector.devShare,
        iterations: 1000,
      });
      expect(exchange.clientShare.toString("hex")).toBe(vector.share);
      expect(exchange.clientConfirm.toString("hex")).toBe(vector.clientProof);
      expect(exchange.deviceConfirm.toString("hex")).toBe(vector.deviceProof);
      expect(exchange.sharedKey.toString("hex")).toBe(vector.key);
      const cipher = new TpapCipher(exchange.sharedKey);
      const packet = Buffer.from(vector.packet, "hex");
      expect(cipher.encode(sequence, payload)).toEqual(packet);
      expect(cipher.decode(packet, sequence)).toEqual(payload);
      expect(() => cipher.decode(packet, sequence + 1)).toThrow("sequence");
      packet[packet.length - 1] ^= 1;
      expect(() => cipher.decode(packet, sequence)).toThrow("encryption check");
    } finally {
      random.mockRestore();
    }
  });
});
