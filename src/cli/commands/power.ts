import { isIPv4 } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { KasaLan } from "../../client-lan.js";
import { resolveConfig } from "../../config.js";
import { ConfigError } from "../../errors.js";
import { discoverKasa, localHost, macAddress, privateAddress } from "../../kasa-discovery.js";
import { cyclePower } from "../../power-cycle.js";
import { loadSettings } from "../../settings.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun,
  type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { cloud, readAccount } from "./cloud.js";

export type PowerAction = "on" | "off" | "blink";
type Options = GuardOptions & { account?: string };
type Reader = {
  discover: typeof discoverKasa;
  connect(...args: Parameters<typeof KasaLan.connect>): Promise<Pick<KasaLan, "read" | "setPower">>;
};
const local: Reader = { discover: discoverKasa, connect: KasaLan.connect };

const macPattern = /^(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}$|^[0-9a-f]{12}$/i;

export async function resolveLocalDevice(target: string, opts: Options, discover = discoverKasa) {
  const address = isIPv4(target) ? localHost(target) : undefined;
  const settings = loadSettings();
  const config = resolveConfig(opts, settings);
  let selector = address ?? (macPattern.test(target) ? macAddress(target) : undefined);
  if (!selector) {
    const matches = Object.entries(settings.devices ?? {}).filter(([, known]) =>
      known.name?.toLowerCase() === target.toLowerCase());
    if (matches.length > 1) throw new ConfigError("More than one Kasa device has that name. Use its full MAC address.");
    if (matches[0]) selector = macAddress(matches[0][0]);
    else {
      const vendor = cloud(config, reporter(opts));
      const session = await vendor.login(readAccount(config));
      const devices = (await vendor.deviceCatalog(session)).filter(({ name }) => name.toLowerCase() === target.toLowerCase());
      if (devices.length !== 1 || !devices[0]) throw new ConfigError("Could not identify one Kasa device with that name.");
      selector = macAddress(devices[0].mac);
    }
  }
  const known = Object.entries(settings.devices ?? {}).find(([mac, value]) =>
    macAddress(mac) === selector || (address !== undefined && value.address === address))?.[1];
  if (known?.probe === false) throw new ConfigError("Local access to this device is paused in the settings.");
  const lastAddress = known?.address;
  const addresses = address ? [address] : lastAddress && privateAddress(lastAddress) ? [lastAddress] : [];
  const found = settings.discovery === "direct" ? await discover(addresses, 2400, false) : await discover(addresses, 1800);
  const candidates = found.filter((device) => address ? device.address === address : device.mac === selector);
  const [device] = candidates;
  if (!device || candidates.length !== 1) {
    throw new ConfigError(`Could not identify one Kasa device for ${selector}.`,
      "Check that the device is on the same network and try its full MAC address.");
  }
  const account = device.protocol === "XOR" || device.factory ? undefined : readAccount(config);
  return { device, account, timeout: Math.min(config.timeoutMs ?? 2500, 8000) };
}

async function openTarget(target: string, opts: Options, io: Reader) {
  const { device, account, timeout } = await resolveLocalDevice(target, opts, io.discover);
  const connect = () => io.connect(device, account, timeout);
  const session = await connect();
  return { device, session, connect, state: await session.read() };
}

export async function stateCommand(target: string, opts: Options, io: Reader = local): Promise<void> {
  const { device, state } = await openTarget(target, opts, io);
  const power = state.on === null ? undefined : state.on ? "on" : "off";
  reporter(opts).result({
    mac: device.mac, address: device.address, model: device.model, protocol: device.protocol,
    version: device.version, local: "ok", power, network: state.network,
  }, `${device.model} ${device.mac} answered locally over ${device.protocol}.${power ? ` Power is ${power}.` : ""}`);
}

export async function powerCommand(
  action: PowerAction,
  target: string,
  opts: Options,
  io: Reader & { wait(ms: number): Promise<unknown> } = { ...local, wait: delay },
): Promise<void> {
  const r = reporter(opts);
  assertWritable(opts);
  const address = isIPv4(target) ? localHost(target) : undefined;
  const selector = address ?? (macPattern.test(target) ? macAddress(target) : target.replace(/[\p{C}]/gu, " "));
  const summary = action === "blink"
    ? `Turn ${selector} off and on three times, ending on.`
    : `Turn ${selector} ${action}.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }

  const { device, session, connect, state: initial } = await openTarget(target, opts, io);
  if (initial.on === null || (action === "blink" && /BULB|LIGHT/.test(device.deviceType ?? ""))) {
    throw new ConfigError("The device did not report a supported output for this operation.");
  }
  const expected = action !== "off";
  const details = { mac: device.mac, address: device.address, power: expected ? "on" : "off" };
  if (action !== "blink" && initial.on === expected) {
    printDryRun(dryRunSummary(false, `${device.mac} is already ${action}.`), false, r, details);
    return;
  }

  const consent = await confirmDestructive(summary, opts);
  if (!consent.confirmed) {
    const outcome = abortOutcome(consent.reason, "Power change cancelled.");
    r.result(outcome, outcome.hint ?? outcome.summary);
    if (!outcome.ok) process.exitCode = 1;
    return;
  }

  if (action === "blink") {
    await cyclePower((on) => session.setPower(on), 3, 600, io.wait, async () => {
      const replacement = await connect();
      await replacement.read();
      await replacement.setPower(true);
    });
  } else {
    await session.setPower(expected);
  }
  const final = await session.read().catch(async () => (await connect()).read());
  if (final.on !== expected) {
    throw new ConfigError(`The device did not confirm that its output is ${details.power}.`);
  }
  const message = action === "blink" ? `Blinked ${device.mac} three times. The output is on.`
    : `Turned ${device.mac} ${action}.`;
  printDryRun(dryRunSummary(true, message), false, r, details);
}
