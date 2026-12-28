import { getWifiPassword, removeWifiPassword, saveWifiPassword, storeLabel } from "../../auth.js";
import { SetupClient, localHost, normalizeMac } from "../../client-tpap.js";
import { KasaLan } from "../../client-lan.js";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { promptSecret } from "../../login/prompt.js";
import {
  abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions,
} from "../guardrails.js";
import { withSetupWifi } from "../../setup-wifi.js";
import { reporter } from "../output.js";
import { readAccount } from "./cloud.js";
import { resolveLocalDevice } from "./power.js";

const defaultHost = "192.168.0.1";
type DeviceOptions = { json?: boolean; mac: string; host?: string; account?: string; wait?: number; model?: string; capabilities?: boolean };

function deviceOptions(opts: DeviceOptions) {
  return { host: localHost(opts.host ?? defaultHost), mac: normalizeMac(opts.mac) };
}

function setupModel(model?: string): string {
  const name = model ?? "EP25";
  if (!/^(EP25|KS225)(?:\(|$)/i.test(name)) throw new UsageError("Use --model EP25 or KS225 for Wi-Fi setup.");
  return name;
}

function networkName(ssid: string): void {
  if (!ssid || Buffer.byteLength(ssid) > 32 || /[\p{C}]/u.test(ssid)) {
    throw new UsageError("Enter a Wi-Fi network name of 1 to 32 bytes.");
  }
}

function validateWifiPassword(password: string): void {
  if (Buffer.byteLength(password) < 8 || (Buffer.byteLength(password) > 63 && !/^[\da-f]{64}$/i.test(password))) {
    throw new UsageError("Enter a WPA2 password of 8 to 63 bytes, or a 64-digit hexadecimal key.");
  }
}

export async function scanCommand(opts: DeviceOptions): Promise<void> {
  const r = reporter(opts);
  const device = deviceOptions(opts);
  const cfg = resolveConfig(opts);
  const connect = () => SetupClient.connect({ ...device, account: cfg.apiKey ? readAccount(cfg) : undefined,
    factoryPassword: process.env.KASA_SETUP_PASSWORD });
  const model = setupModel(opts.model);
  if (opts.capabilities) {
    const components = await withSetupWifi(device.mac, device.host, opts.wait ?? 120, r.note,
      async () => (await connect()).setupCapabilities(), undefined, model);
    r.result(components, components.map(({ id, ver_code }) => `${id} (${ver_code})`).join("\n") || "No setup capabilities reported.");
    return;
  }
  const networks = await withSetupWifi(device.mac, device.host, opts.wait ?? 120, r.note,
    async () => (await connect()).scan(), undefined, model);
  r.result(networks, networks.map((n) => `${n.ssid.replace(/[\p{C}]/gu, " ")}  (${n.security})`).join("\n") || "No Wi-Fi networks found.");
}

export async function setupCommand(ssid: string, opts: DeviceOptions & GuardOptions): Promise<void> {
  const r = reporter(opts);
  assertWritable(opts);
  networkName(ssid);
  const device = deviceOptions(opts);
  const summary = `Ask ${setupModel(opts.model)} ${device.mac} at ${device.host} to join ${ssid} using WPA2.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  const reply = await confirmDestructive(summary, opts);
  if (!reply.confirmed) {
    const outcome = abortOutcome(reply.reason, "Wi-Fi setup cancelled.");
    r.result(outcome, outcome.hint ?? outcome.summary);
    if (!outcome.ok) process.exitCode = 1;
    return;
  }

  const status = await performSetup(ssid, opts, r.note);
  if (status === "unconfirmed") {
    r.result({
      ok: false, dryRun: false, changed: null, status,
      summary: "The plug disconnected before it confirmed the request. Check the router or run kasa cloud.",
    }, "The plug disconnected before it confirmed the request. Check the router or run kasa cloud.");
    process.exitCode = 1;
    return;
  }
  printDryRun(dryRunSummary(true, `The plug accepted the request to join ${ssid}.`), false, r);
}

export async function performSetup(ssid: string, opts: DeviceOptions, note: (message: string) => void,
  onWrite?: () => void,
): Promise<"accepted" | "unconfirmed"> {
  networkName(ssid);
  const device = deviceOptions(opts);
  const account = readAccount(resolveConfig(opts));
  const password = getWifiPassword(ssid);
  if (!password) throw new ConfigError("No Wi-Fi password is saved for that network.",
    "Save it with `kasa wifi-password <ssid>` while connected to the internet, or set KASA_WIFI_PASSWORD.");
  validateWifiPassword(password);
  return withSetupWifi(device.mac, device.host, opts.wait ?? 120, note, async (signal) =>
    (await SetupClient.connect({ ...device, account, factoryPassword: process.env.KASA_SETUP_PASSWORD }))
      .join(ssid, password, account, signal, onWrite), undefined, setupModel(opts.model));
}

export async function wifiMoveCommand(target: string, ssid: string, opts: GuardOptions & { account?: string }) {
  const r = reporter(opts);
  assertWritable(opts);
  networkName(ssid);
  const summary = `Move ${target.replace(/[\p{C}]/gu, " ")} to the WPA2 network ${ssid}.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  const consent = await confirmDestructive(summary, opts);
  if (!consent.confirmed) {
    const outcome = abortOutcome(consent.reason, "Wi-Fi move cancelled.");
    r.result(outcome, outcome.hint ?? outcome.summary);
    if (!outcome.ok) process.exitCode = 1;
    return;
  }
  const password = getWifiPassword(ssid);
  if (!password) throw new ConfigError("No Wi-Fi password is saved for that network.");
  validateWifiPassword(password);
  const { device, account, timeout } = await resolveLocalDevice(target, opts);
  const session = await KasaLan.connect(device, account, timeout);
  if ((await session.read()).network === ssid) {
    printDryRun(dryRunSummary(false, "The device is already on that Wi-Fi network."), false, r);
    return;
  }
  const status = await session.moveWiFi(ssid, password, account);
  if (status === "unconfirmed") {
    throw new ConfigError("The device disconnected before it confirmed the Wi-Fi move. Check the router before retrying.");
  }
  printDryRun(dryRunSummary(true, `The device accepted the request to join ${ssid}.`), false, r);
}

export async function wifiNetworksCommand(target: string, opts: { json?: boolean; account?: string }) {
  const r = reporter(opts);
  const { device, account, timeout } = await resolveLocalDevice(target, opts);
  const session = await KasaLan.connect(device, account, timeout);
  await session.read();
  const networks = await session.scanWiFi();
  r.result(networks, networks.map(({ ssid }) => ssid.replace(/[\p{C}]/gu, " ")).join("\n") || "No Wi-Fi networks found.");
}

export async function wifiPasswordCommand(ssid: string, opts: { json?: boolean; remove?: boolean }): Promise<void> {
  const r = reporter(opts);
  networkName(ssid);
  if (opts.remove) {
    removeWifiPassword(ssid);
    r.result({ removed: true }, "Removed the saved Wi-Fi password.");
    return;
  }
  const password = process.env.KASA_WIFI_PASSWORD || await promptSecret("Wi-Fi password: ");
  validateWifiPassword(password);
  const stored = saveWifiPassword(ssid, password);
  r.result({ saved: true, credentialStore: stored }, `Saved the Wi-Fi password to the ${storeLabel(stored)}.`);
}
