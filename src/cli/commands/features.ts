import { z } from "zod";
import { readCloudPower, setCloudPower } from "../../client-cloud.js";
import { KasaLan, legacyPayload, legacyTarget, type LegacyRpc } from "../../client-lan.js";
import { resolveConfig } from "../../config.js";
import { deviceFeatures, getDeviceFeature, type FeatureRpc } from "../../device-features.js";
import { ConfigError, UsageError } from "../../errors.js";
import { macAddress } from "../../kasa-discovery.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter, type Reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";
import { cloud, readAccount } from "./cloud.js";
import { resolveLocalDevice } from "./power.js";

type Options = BodyOptions & GuardOptions & { viaCloud?: boolean; account?: string; child?: string };

type Open = (target: string, opts: Options, r: Reporter, operation: string) => Promise<FeatureRpc>;
const unchanged = Symbol("unchanged");

export function deviceNamesMatch(selector: string, device: { name: string; mac: string }): boolean {
  return selector.replace(/[:-]/g, "").toUpperCase() === device.mac.replace(/[:-]/g, "").toUpperCase() ||
    selector.toLowerCase() === device.name.toLowerCase();
}

export async function openCloudDevice(target: string, opts: Options, r: Reporter) {
  const cfg = resolveConfig(opts);
  const client = cloud(cfg, r);
  const account = readAccount(cfg);
  const session = await client.login(account);
  const matches = (await client.deviceCatalog(session)).filter((device) => deviceNamesMatch(target, device));
  const device = matches[0];
  if (matches.length !== 1 || !device?.id) throw new ConfigError("Could not select a cloud device. Use its full MAC address.");
  return { client, session, account, device: { ...device, id: device.id } };
}

export async function openFeature(target: string, opts: Options, r: Reporter, operation: string): Promise<FeatureRpc> {
  if (!opts.viaCloud) {
    const { device, account, timeout } = await resolveLocalDevice(target, opts);
    if (getDeviceFeature(operation)?.legacyOnly && device.protocol !== "XOR") {
      throw new ConfigError("This feature is for legacy Kasa firmware. Use the operation without the legacy prefix.");
    }
    const lan = await KasaLan.connect(device, account, timeout);
    await lan.read();
    if (opts.child) {
      const child = await lan.child(opts.child);
      return child.query.bind(child);
    }
    return lan.rpc.bind(lan);
  }
  const { client, session, device } = await openCloudDevice(target, opts, r);
  return async (method, params, legacy) => {
    const old = device.type?.startsWith("IOT.");
    if (getDeviceFeature(operation)?.legacyOnly && !old) {
      throw new ConfigError("This feature is for legacy Kasa firmware. Use the operation without the legacy prefix.");
    }
    const outputChange = z.strictObject({ device_on: z.boolean() }).safeParse(params);
    if (!old && ["firmware", "firmware-progress", "firmware-update"].includes(operation)) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(device.id)) throw new ConfigError("The cloud device ID is invalid.");
      const app = await client.appService(session);
      const prefix = `/v1/things/${device.id}`;
      if (operation === "firmware-update") {
        await app.request(`${prefix}/command/firmware-upgrade`, { method: "POST" });
        return;
      }
      const { data } = await app.request(`${prefix}/firmwares/${operation === "firmware" ? "latest" : "process"}`);
      return data;
    }
    if (!old && (operation === "output" || operation === "output-set")) {
      const app = await client.appService(session);
      if (operation === "output") return { device_on: (await readCloudPower(app, device.id)).on };
      if (!outputChange.success) throw new ConfigError("The cloud power request is invalid.");
      return await setCloudPower(app, device.id, outputChange.data.device_on) ? undefined : unchanged;
    }
    if (old && !legacy) throw new ConfigError("This operation has no legacy cloud equivalent.");
    const legacyCall: LegacyRpc | undefined = old && operation === "output-set" && outputChange.success &&
      (/BULB|LIGHT/.test(device.type ?? "") || /^KL430\b/i.test(device.model))
      ? { module: "smartlife.iot.smartbulb.lightingservice", method: "transition_light_state",
        strip: { module: "smartlife.iot.lightStrip", method: "set_light_state" },
        params: { on_off: outputChange.data.device_on ? 1 : 0 } } : legacy;
    const legacyCommand = legacyCall && legacyTarget(legacyCall, device.model);
    const request = old && legacyCommand ? legacyPayload(legacyCommand)
      : { method, params: params ?? {} };
    const answer = await client.passthrough(session, device, request);
    if (old && legacyCommand) {
      const data = z.record(z.string(), z.record(z.string(), z.unknown())).safeParse(answer);
      const output = data.success ? data.data[legacyCommand.module]?.[legacyCommand.method] : undefined;
      const check = z.object({ err_code: z.literal(0) }).passthrough().safeParse(output);
      if (check.success) return check.data;
    } else {
      const check = z.object({ error_code: z.literal(0), result: z.unknown().optional() }).safeParse(answer);
      if (check.success) return check.data.result;
    }
    throw new ConfigError("The device refused the cloud operation.");
  };
}

async function consent(summary: string, opts: Options, r: Reporter): Promise<boolean> {
  const answer = await confirmDestructive(summary, opts);
  if (answer.confirmed) return true;
  const outcome = abortOutcome(answer.reason, "Device change cancelled.");
  r.result(outcome, outcome.hint ?? outcome.summary);
  if (!outcome.ok) process.exitCode = 1;
  return false;
}

export async function featureCommand(target: string, name: string, opts: Options, connect: Open = openFeature): Promise<void> {
  const r = reporter(opts);
  const feature = getDeviceFeature(name);
  if (!feature) throw new UsageError("Unknown device feature. Run `kasa features` for the list.");
  if (feature.write) assertWritable(opts);
  else if (opts.dryRun || opts.yes) throw new UsageError("This feature only reads the device.");
  if (feature.localAccount && opts.viaCloud) throw new UsageError("Account binding requires a direct local connection.");
  if (opts.child !== undefined) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(opts.child)) throw new UsageError("Enter one valid child device ID.");
    if (opts.viaCloud || feature.legacyOnly) throw new UsageError("Child selection needs a local SMART device.");
  }
  const body = await readJsonBody(opts);
  if (!feature.input && body !== undefined) throw new UsageError("This feature does not take a request body.");
  const checked = feature.input?.safeParse(body);
  if (checked && !checked.success) {
    const fields = checked.error.issues.map(({ path, message }) => `${path.join(".") || "body"} ${message}`);
    throw new UsageError(`Invalid ${name} settings (${fields.join(", ")}).`);
  }
  const input = checked?.data ?? feature.defaults ?? {};
  const label = target.replace(/[\p{C}]/gu, " ");
  const summary = `Run ${name} on ${label}${opts.child ? ` child ${opts.child}` : ""}${opts.viaCloud ? " through TP-Link cloud" : ""}.`;
  if (feature.write && opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  if (feature.write && !await consent(summary, opts, r)) return;
  let params = input;
  if (feature.localAccount) {
    const { email, password } = readAccount(resolveConfig(opts));
    params = { username: email, password };
  }
  const rpc = await connect(target, opts, r, name);
  const result = feature.query ? await feature.query(rpc, params)
    : await rpc(feature.method, feature.params?.(params) ?? params, feature.legacy?.(params));
  if (feature.write) {
    printDryRun(dryRunSummary(result !== unchanged, result === unchanged
      ? "The device was already in the requested state." : `The device accepted ${name}.`), false, r);
    return;
  }
  const output = feature.output?.safeParse(result);
  if (!output?.success) throw new ConfigError(`Unexpected ${name} reply from the device.`);
  const firmware = z.object({ fw_ver: z.string(), need_to_upgrade: z.boolean(), release_date: z.string().optional() });
  const progress = z.object({ status: z.number(), download_progress: z.number() });
  const version = name === "firmware" ? firmware.safeParse(output.data) : undefined;
  const download = name === "firmware-progress" ? progress.safeParse(output.data) : undefined;
  const pretty = version?.success
    ? [`Firmware version ${version.data.fw_ver}`, version.data.need_to_upgrade ? "Update available." : "Up to date.",
        version.data.release_date].filter(Boolean).join("  ").replace(/[\p{C}]/gu, " ")
    : download?.success ? `Firmware download ${download.data.download_progress}% (device status ${download.data.status}).`
    : JSON.stringify(output.data, null, 2);
  r.result(output.data, pretty);
}

export function featuresCommand(opts: { json?: boolean }): void {
  const operations = Object.entries(deviceFeatures).map(([name, spec]) =>
    ({ name, write: Boolean(spec.write), takesData: Boolean(spec.input) }));
  reporter(opts).result(operations,
    operations.map((entry) => `${entry.name}  ${entry.write ? "write" : "read"}${entry.takesData ? "  --data required" : ""}`).join("\n"));
}

export async function unbindCommand(target: string, opts: Options): Promise<void> {
  assertWritable(opts);
  const r = reporter(opts);
  const summary = `Remove ${target.replace(/[\p{C}]/gu, " ")} from the TP-Link account.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  if (!await consent(summary, opts, r)) return;
  const { client, session, account, device } = await openCloudDevice(target, opts, r);
  await client.unbind(session, device.id, account.email);
  if ((await client.deviceCatalog(session)).some(({ id }) => id === device.id)) {
    throw new ConfigError("TP-Link did not confirm removal from the account.");
  }
  printDryRun(dryRunSummary(true, "Removed the device from the TP-Link account."), false, r, { mac: macAddress(device.mac) });
}
