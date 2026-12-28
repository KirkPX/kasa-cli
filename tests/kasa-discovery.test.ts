import { EventEmitter } from "node:events";
import { createSocket } from "node:dgram";
import { describe, expect, it, vi } from "vitest";
import { discoverKasa } from "../src/kasa-discovery.js";

vi.mock("node:dgram", () => ({ createSocket: vi.fn() }));

const first = "192.168.10.2";
const second = "192.168.10.3";

function advertise(socket: EventEmitter, address: string, mac: string, protocol: string) {
  const reply = {
    error_code: 0,
    result: {
      mac, device_type: "SMART.KASAPLUG", device_model: "EP25(US)",
      mgt_encrypt_schm: { encrypt_type: protocol, http_port: 80, lv: 2 },
      ...(protocol === "TPAP" ? { tpap: { tls: 0, dac: 0, pake: [2] } } : {}),
    },
  };
  socket.emit("message", Buffer.concat([Buffer.alloc(16), Buffer.from(JSON.stringify(reply))]),
    { address, port: 20002 });
}

describe("Kasa discovery", () => {
  it("keeps the TPAP offer when KLAP also answers and collects replies from both addresses", async () => {
    const events = new EventEmitter();
    vi.mocked(createSocket).mockReturnValueOnce(Object.assign(events, {
      bind: (_port: number, _address: string, ready: () => void) => ready(),
      send: vi.fn(),
      close: vi.fn(),
    }) as unknown as ReturnType<typeof createSocket>);
    const devices = discoverKasa([first, second], 30, false, Buffer.from([1]));
    advertise(events, first, "001122334455", "KLAP");
    advertise(events, first, "001122334455", "TPAP");
    advertise(events, second, "001122334466", "KLAP");
    advertise(events, first, "001122334455", "KLAP");
    expect(await devices).toMatchObject([
      { address: first, protocol: "TPAP", tpap: { pake: [2] } },
      { address: second, protocol: "KLAP" },
    ]);
  });
});
