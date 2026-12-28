import { KasaLan } from "../../client-lan.js";
import { resolveConfig, type ResolvedConfig } from "../../config.js";
import { inspectHouse, type ReadSide } from "../../diagnose-home.js";
import { ConfigError } from "../../errors.js";
import { discoverKasa } from "../../kasa-discovery.js";
import { loadSettings, type Settings } from "../../settings.js";
import { reporter, type Reporter } from "../output.js";
import { cloud, readAccount } from "./cloud.js";

export function inventoryReader(cfg: ResolvedConfig, settings: Settings, r: Reporter): ReadSide {
  return {
    discover: (addresses) => discoverKasa(addresses, 2400, settings.discovery !== "direct"),
    read: async (device) => {
      const account = device.protocol === "XOR" ? undefined : readAccount(cfg);
      return (await KasaLan.connect(device, account, Math.min(cfg.timeoutMs ?? 3000, 8000))).read();
    },
    cloud: async () => cloud(cfg, r).devices(readAccount(cfg)),
  };
}

type Options = { json?: boolean; account?: string; baseUrl?: string };
export async function devicesCommand(target: string | undefined, opts: Options): Promise<void> {
  const r = reporter(opts);
  const settings = loadSettings();
  const cfg = resolveConfig(opts, settings);
  const result = await inspectHouse(settings, { device: target }, inventoryReader(cfg, settings, r));
  for (const issue of result.findings) if (issue.status !== "ok") r.warn(issue.summary);
  const rows = result.rows.map(({ row }) => row);
  const pretty = rows.map((row) => [
    row.name.replace(/[\p{C}]/gu, " "), row.mac, row.address ?? "no address",
    `local ${row.local}`, `cloud ${row.cloud}`, row.power ? `power ${row.power}` : undefined,
  ].filter(Boolean).join("  ")).join("\n");
  if (target) {
    if (rows.length !== 1) throw new ConfigError("Could not identify one Kasa device. Use its full MAC address.");
    r.result(rows[0], pretty);
    return;
  }
  r.result(rows, pretty || "No Kasa devices found.");
}
