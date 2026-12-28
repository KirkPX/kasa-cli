import { EventEmitter } from "node:events";
import { createConnection } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { KasaLan } from "../src/client-lan.js";
import { xorData } from "../src/kasa-discovery.js";

vi.mock("node:net", async (original) => ({
  ...await original<typeof import("node:net")>(),
  createConnection: vi.fn(),
}));

// The legacy protocol uses a fixed starting byte, with no sign-in or session key.
const infoRequest = Buffer.from(
  "0000001dd0f281f88bff9af7d5ef94b6d1b4c09fec95e68fe187e8caf08bf68bf6", "hex");
const offRequest = Buffer.from(
  "0000002ad0f281f88bff9af7d5ef94b6c5a0d48bf99cf091e8b7c4b0d1a5c0e2d8a381f286e793f6d4eedea3dea3", "hex");
const infoReply = Buffer.from(
  "00000041d0f281f88bff9af7d5ef94b6d1b4c09fec95e68fe187e8caf08ba9c4a5c6e4defcccfccdfccefccffcc8fcc9fcdef2d0a2c7abcab3ec9feb8afe9bb983b2cfb2cf", "hex");
const offReply = Buffer.from(
  "0000002dd0f281f88bff9af7d5ef94b6c5a0d48bf99cf091e8b7c4b0d1a5c0e2d8a381e496e4bbd8b7d3b694ae9ee39ee3", "hex");

function fakeSocket(request: Buffer, reply: Buffer) {
  const socket = new EventEmitter();
  vi.mocked(createConnection).mockImplementationOnce(() => {
    queueMicrotask(() => socket.emit("connect"));
    return Object.assign(socket, {
      destroy: vi.fn(),
      write: vi.fn((body: Buffer) => {
        expect(body).toEqual(request);
        socket.emit("data", reply.subarray(0, 2));
        socket.emit("data", reply.subarray(2, 16));
        socket.emit("data", reply.subarray(16));
      }),
    }) as unknown as ReturnType<typeof createConnection>;
  });
}

describe("legacy XOR protocol vectors", () => {
  it("encodes and decodes a fixed python-kasa packet", () => {
    const request = Buffer.from('{"system":{"get_sysinfo":{}}}');
    expect(xorData(request)).toEqual(infoRequest.subarray(4));
    expect(xorData(infoRequest.subarray(4), true)).toEqual(request);
  });

  it("reads identity and operates a fake relay over length-prefixed TCP", async () => {
    fakeSocket(infoRequest, infoReply);
    fakeSocket(offRequest, offReply);
    const device = await KasaLan.connect({
      mac: "00:11:22:33:44:55", address: "192.168.10.2", model: "HS103", protocol: "XOR", port: 9999,
    });
    expect(await device.read()).toMatchObject({ on: true });
    await expect(device.setPower(false)).resolves.toBeUndefined();
    expect(createConnection).toHaveBeenCalledWith({ host: "192.168.10.2", port: 9999 });
  });
});
