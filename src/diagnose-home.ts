import { setTimeout as delay } from "node:timers/promises";
import type { CloudClient } from "./client-cloud.js";
import type { LocalState } from "./client-lan.js";
import { macAddress, privateAddress, type Advertisement } from "./kasa-discovery.js";
import { ConfigError, InterruptedError, LoginError, NetworkError, TimeoutError } from "./errors.js";
import type { KnownDevice, Settings } from "./settings.js";
import { cyclePower } from "./power-cycle.js";

export type Action = "setup" | "turn-on" | "power-cycle";
type CloudDevice = Awaited<ReturnType<CloudClient["devices"]>>[number];
type Local = "ok" | "no-answer" | "unknown";
type Cloud = "online" | "offline" | "unknown";
type Outcome = { attempted: boolean; result: "fixed" | "failed" | "skipped" | "waiting"; detail: string };
export type Finding = {
  id: string;
  target: string;
  status: "ok" | "warn" | "fail";
  summary: string;
  cause?: string;
  fix: { by: "cli" | "person" | "none"; action: string; step?: string; risk: "low" | "high" };
  repair: Outcome;
};
export type Device = {
  id: string;
  name: string;
  model: string | null;
  mac: string;
  address: string | null;
  local: Local;
  cloud: Cloud;
  lastSeen: string | null;
  network: string | null;
  power?: "on" | "off";
  protocol?: string;
};
export type DoctorOptions = {
  repair?: boolean;
  wait?: number;
  dryRun?: boolean;
  json?: boolean;
  yes?: boolean;
  readOnly?: boolean;
  device?: string;
  address?: string;
  model?: string;
  ssid?: string;
  repairAction?: Action;
};
type Status = {
  row: Device;
  config: KnownDevice;
  advertisement?: Advertisement;
  state?: LocalState;
  localIssue?: string;
};
type Snapshot = {
  rows: Status[];
  all: Map<string, Status>;
  findings: Finding[];
};
type Proposal = {
  action: Action;
  mac: string;
  subject: string;
  network?: string;
  finding: Finding;
  powerCycled?: boolean;
};
export type ReadSide = {
  discover(addresses: string[]): Promise<Advertisement[]>;
  read(device: Advertisement): Promise<LocalState>;
  cloud(): Promise<CloudDevice[]>;
};
type WriteSide = {
  confirm(message: string): Promise<"yes" | "declined" | "needs-yes">;
  setPower(device: Advertisement, on: boolean): Promise<void>;
  setup(mac: string, network: string, wait: number, onWrite: () => void, model?: string): Promise<"accepted" | "unconfirmed">;
  sleep(ms: number): Promise<unknown>;
  note(message: string): void;
};
export type DoctorIO = ReadSide & WriteSide;

function knownMac(value?: string): string | undefined {
  if (!value) return;
  try { return macAddress(value); } catch { return undefined; }
}

function check(id: string, target: string, status: Finding["status"], summary: string, cause?: string): Finding {
  return { id: `kasa.${id}`, target, status, summary, ...(cause ? { cause } : {}),
    fix: { by: "none", action: "", risk: "low" }, repair: { attempted: false, result: "skipped", detail: "" } };
}

function statusFor(mac: string): Status {
  return { config: {}, row: { mac, id: mac, name: mac, model: null, address: null,
    local: "unknown", cloud: "unknown", lastSeen: null, network: null } };
}

function isDevice(cloud: CloudDevice): boolean {
  if (cloud.type) return /^(?:SMART\.KASA|IOT\.SMART)/.test(cloud.type);
  return /^(?:EP|HS|KP|KS|KL|LB|ES)\d/.test(cloud.model);
}

function filtered(all: Map<string, Status>, selector?: string): Status[] {
  if (!selector) return [...all.values()].sort((a, b) => a.row.mac.localeCompare(b.row.mac));
  const mac = knownMac(selector);
  return [...all.values()].filter(({ row, config }) =>
    row.mac === mac || row.address === selector || (row.address === null && config.address === selector) ||
    row.name.toLowerCase() === selector.toLowerCase());
}

export async function inspectHouse(settings: Settings, opts: DoctorOptions, io: ReadSide): Promise<Snapshot> {
  const all = new Map<string, Status>();
  function device(mac: string): Status {
    const current = all.get(mac) ?? statusFor(mac);
    all.set(mac, current);
    return current;
  }
  for (const [key, config] of Object.entries(settings.devices ?? {})) {
    const current = device(macAddress(key));
    current.config = config;
    current.row.name = config.name ?? current.row.mac;
    current.row.model = config.model ?? null;
  }
  const target = knownMac(opts.device);
  if (target) {
    const selected = device(target);
    if (opts.address) selected.config = { ...selected.config, address: opts.address };
    if (opts.model) selected.row.model = opts.model;
    if (opts.ssid) selected.config = { ...selected.config, network: opts.ssid };
  }
  const matching = opts.device ? filtered(all, opts.device) : [];
  const candidates = matching.length ? matching : [...all.values()];
  const addresses = candidates.flatMap(({ config }) => {
    const source = knownMac(config.poweredBy);
    const supplier = source ? all.get(source) : undefined;
    return [config.probe === false ? null : config.address, supplier?.config.probe === false ? null : supplier?.config.address]
      .filter((address): address is string =>
      typeof address === "string" && privateAddress(address));
  });
  if (opts.device && privateAddress(opts.device) && !matching.some(({ config }) => config.probe === false)) {
    addresses.push(opts.device);
  }
  const [lan, account] = await Promise.allSettled([io.discover(addresses), io.cloud()]);
  const findings: Finding[] = [];
  if (lan.status === "rejected") findings.push(check("local-discovery", "install", "fail", "Kasa local discovery did not finish."));
  if (account.status === "fulfilled") {
    findings.push(check("cloud", "install", "ok", "The TP-Link account and device list answered."));
    for (const row of account.value.filter(isDevice)) {
      const mac = knownMac(row.mac);
      if (!mac) continue;
      const current = device(mac);
      current.row.name = current.config.name ?? row.name;
      current.row.model ??= row.model;
      current.row.cloud = row.status;
      current.row.lastSeen = row.lastSeen;
    }
  } else {
    const error: unknown = account.reason;
    findings.push(check("cloud", "install", error instanceof ConfigError ? "warn" : "fail",
      error instanceof ConfigError || error instanceof LoginError ? error.message : "The TP-Link cloud check failed.",
      error instanceof ConfigError ? error.hint : undefined));
  }
  if (lan.status === "fulfilled") {
    for (const advert of lan.value) {
      const current = device(advert.mac);
      if (current.config.probe === false) continue;
      current.advertisement = advert;
      current.row.address = advert.address;
      current.row.model ??= advert.model;
      current.row.protocol = advert.protocol;
      if (advert.name && current.row.name === current.row.mac) current.row.name = advert.name;
    }
    for (const current of all.values()) {
      if (!current.advertisement && current.config.probe !== false) current.row.local = "no-answer";
    }
  }
  const rows = filtered(all, opts.device);
  if (opts.device && rows.length !== 1) {
    findings.push(check("device-selection", "install", "fail",
      rows.length ? "The device selector matches more than one device." : "No Kasa device matches the selector."));
    return { rows, all, findings };
  }
  const supplies = rows.flatMap((item) => {
    const id = knownMac(item.config.poweredBy);
    const supplier = id ? all.get(id) : undefined;
    return supplier ? [supplier] : [];
  });
  await Promise.all([...new Set([...rows, ...supplies])].map(async (current) => {
    if (!current.advertisement) return;
    if (current.advertisement.factory) {
      current.localIssue = "The device is in setup mode.";
      return;
    }
    try {
      current.state = await io.read(current.advertisement);
      current.row.local = "ok";
      current.row.network = current.state.network;
      const type = current.advertisement.deviceType;
      const relay = type ? /PLUG|SWITCH|DIMMER/.test(type) : /^(EP|HS|KP|KS|ES)\d/.test(current.advertisement.model);
      if (relay && typeof current.state.on === "boolean") {
        current.row.power = current.state.on ? "on" : "off";
      }
      if (!current.config.name && current.state.name) current.row.name = current.state.name;
    } catch (error) {
      if (error instanceof TimeoutError || error instanceof NetworkError) current.row.local = "no-answer";
      current.localIssue = error instanceof ConfigError ? error.message
        : "The device answered discovery but its local status could not be read.";
    }
  }));
  return { rows, all, findings };
}

function makeProposal(action: Action, row: Status, subject: Status, issue: Finding, network?: string): Proposal {
  const step = action === "setup" && !row.advertisement?.factory
    ? `Hold the button on ${row.row.name} for about 10 seconds, until its light shows setup mode.`
    : undefined;
  issue.fix = { by: step ? "person" : "cli",
    action: `kasa.${action}`, ...(step ? { step } : {}), risk: "low" };
  if (action === "setup" && issue.fix.by === "person") {
    issue.repair = { attempted: false, result: "waiting", detail: "Waiting for the plug’s setup hotspot." };
  }
  return { action, mac: row.row.mac, subject: subject.row.mac, network, finding: issue };
}

function markSharedPower(snapshot: Snapshot, proposal: Proposal): void {
  const affected = [...snapshot.all.values()].filter((d) => knownMac(d.config.poweredBy) === proposal.mac).length;
  if (affected <= 1) return;
  proposal.finding.fix = { ...proposal.finding.fix, risk: "high", by: "person",
    step: "Decide whether to switch power for all the devices that use this supply." };
  proposal.finding.repair.detail = "This power change affects more than one device.";
}

function classify(snapshot: Snapshot, settings: Settings, opts: DoctorOptions) {
  const findings = [...snapshot.findings];
  const proposals: Proposal[] = [];
  const explicitPower = opts.repairAction === "turn-on" || opts.repairAction === "power-cycle" ? opts.repairAction : undefined;
  for (const current of snapshot.rows) {
    const { row, state } = current;
    const canSelect = !opts.device || snapshot.rows.length === 1;
    if (current.localIssue) findings.push(check("local-status", row.mac, "warn", current.localIssue));
    if (explicitPower && canSelect) {
      const ready = current.advertisement && state && state.on !== null;
      const needed = ready && (explicitPower === "turn-on" ? !state.on : state.on);
      const issue = check("power-repair", row.mac, ready && !needed ? "ok" : "fail",
        !ready ? `${row.name} could not be checked before the power change.`
        : needed ? (explicitPower === "turn-on" ? `Turn on ${row.name}.` : `Power-cycle ${row.name}.`)
        : `${row.name} is already ${state.on ? "on" : "off"}.`);
      findings.push(issue);
      if (needed) {
        const proposal = makeProposal(explicitPower, current, current, issue);
        markSharedPower(snapshot, proposal);
        proposals.push(proposal);
      }
    }
    if (row.local === "no-answer") {
      findings.push(check("device-offline", row.mac, row.cloud === "online" ? "warn" : "fail",
        row.cloud === "online" ? `${row.name} is online at TP-Link but did not answer locally.`
          : `${row.name} did not answer locally and TP-Link does not show it online.`));
    } else if (row.cloud === "offline") {
      findings.push(check("cloud-offline", row.mac, "fail",
        `${row.name} is offline at TP-Link.`));
    } else if (row.local === "ok") {
      findings.push(check("device-reachable", row.mac, "ok", `${row.name} answered locally.`));
    }
    if (!canSelect || explicitPower || current.config.probe === false) continue;

    const supply = knownMac(current.config.poweredBy);
    const upstream = supply ? snapshot.all.get(supply) : undefined;
    const upstreamOn = upstream?.state?.on;
    const network = opts.ssid ?? current.config.network ?? settings.setupNetwork;
    const wrongNetwork = Boolean(network && row.network && row.network !== network);
    const needSetup = current.advertisement?.factory || wrongNetwork ||
      (row.local === "no-answer" && row.cloud !== "online") || opts.repairAction === "setup";
    if (upstream && upstreamOn !== null && upstreamOn !== undefined && row.local === "no-answer" && row.cloud !== "online" &&
        opts.repairAction !== "setup" && (!upstreamOn || !wrongNetwork)) {
      const action = upstreamOn ? "power-cycle" : "turn-on";
      const issue = check("upstream-power", row.mac, "fail",
        upstreamOn ? `${row.name} may recover by cycling ${upstream.row.name}.`
          : `${upstream.row.name}, which powers ${row.name}, is off.`);
      const proposal = makeProposal(action, upstream, current, issue);
      markSharedPower(snapshot, proposal);
      findings.push(issue);
      proposals.push(proposal);
    } else if (needSetup && network && /^(EP25|KS225)(?:\(|$)/i.test(row.model ?? "") &&
        (row.network !== network || current.advertisement?.factory)) {
      const issue = check(wrongNetwork ? "network-mismatch" : "setup-required", row.mac, "fail",
        wrongNetwork ? `${row.name} is connected to a different Wi-Fi network.`
          : `${row.name} needs setup on its configured Wi-Fi network.`,
        wrongNetwork ? `Current network: ${row.network}. Expected: ${network}.` : undefined);
      findings.push(issue);
      proposals.push(makeProposal("setup", current, current, issue, network));
    } else if (opts.repairAction === "setup" && !network) {
      findings.push(check("setup-settings", row.mac, "fail",
        "Choose the destination Wi-Fi network with --ssid before setting up the plug."));
    } else if (opts.repairAction === "setup" && !/^(EP25|KS225)(?:\(|$)/i.test(row.model ?? "")) {
      findings.push(check("setup-model", row.mac, "fail",
        "This setup command needs an EP25 or KS225. For an offline device, pass --model."));
    }
  }
  return { findings, proposals };
}

function confirmed(proposal: Proposal, snapshot: Snapshot): boolean {
  const target = snapshot.all.get(proposal.mac);
  if (!target) return false;
  if (proposal.action !== "setup") {
    const subject = snapshot.all.get(proposal.subject);
    return target.state?.on === true && (proposal.action !== "power-cycle" || proposal.powerCycled === true) &&
      (proposal.mac === proposal.subject || subject?.row.local === "ok" || subject?.row.cloud === "online");
  }
  return !target.advertisement?.factory && (target.row.network === proposal.network ||
    (target.row.local === "ok" && target.row.network === null && target.row.cloud === "online"));
}

export async function diagnoseHouse(settings: Settings, opts: DoctorOptions, io: DoctorIO, blocked?: string) {
  let snapshot = await inspectHouse(settings, opts, io);
  let { findings, proposals } = classify(snapshot, settings, opts);
  if (blocked) findings.push(check("read-only", "install", "fail", blocked));
  const attempted: Proposal[] = [];
  const completed: Finding[] = [];
  if (opts.repair && !blocked) {
    const handled = new Set<string>();
    for (const proposal of proposals) {
      const { action, finding, mac, network } = proposal;
      const signature = `${mac}:${action}`;
      if (finding.fix.risk === "high" || handled.has(signature)) continue;
      handled.add(signature);
      const summary = action === "setup" ? `Set up ${mac} on ${network}.` : finding.summary;
      if (opts.dryRun) {
        finding.repair = { attempted: false, result: "skipped", detail: `[DRY RUN] ${summary}` };
        continue;
      }
      const confirmation = await io.confirm(summary);
      if (confirmation !== "yes") {
        finding.repair = { attempted: false, result: "skipped",
          detail: confirmation === "needs-yes" ? "Pass --yes to confirm this repair." : "Repair declined." };
        continue;
      }
      const target = snapshot.all.get(mac);
      const markWrite = () => {
        if (!finding.repair.attempted) attempted.push(proposal);
        finding.repair = { attempted: true, result: "waiting", detail: "Waiting for confirmation from the device." };
      };
      try {
        if (action === "setup") {
          if (opts.wait && finding.fix.step) io.note(finding.fix.step);
          const model = target?.row.model;
          if (model && /^KS225(?:\(|$)/i.test(model)) await io.setup(mac, network!, opts.wait ?? 15, markWrite, model);
          else await io.setup(mac, network!, opts.wait ?? 15, markWrite);
        } else if (target?.advertisement) {
          const current = await io.read(target.advertisement);
          if (current.on === null || (action === "power-cycle" && !current.on)) {
            throw new ConfigError("The relay state changed before the repair.");
          }
          if (action === "turn-on" && current.on) {
            finding.status = "ok";
            finding.repair = { attempted: false, result: "skipped", detail: "Power is already on." };
            continue;
          }
          markWrite();
          if (action === "power-cycle") {
            const advert = target.advertisement;
            await cyclePower((on) => io.setPower(advert, on), 1, 2000, io.sleep);
            proposal.powerCycled = true;
          } else {
            await io.setPower(target.advertisement, true);
          }
        }
      } catch (error) {
        if (error instanceof InterruptedError) throw error;
        if (error instanceof TimeoutError && !finding.repair.attempted && action === "setup") {
          finding.repair = { attempted: false, result: "waiting",
            detail: "The setup hotspot did not appear. Use --wait to allow time for the button step." };
        } else {
          finding.repair = { attempted: finding.repair.attempted, result: "failed",
            detail: action === "setup" ? "Could not complete plug setup. Check the saved passwords and setup mode."
              : "The power change did not complete. Check the device before trying again." };
        }
      }
      completed.push(finding);
    }
  }

  if (attempted.length) {
    for (let attempt = 0; attempt < 7; attempt++) {
      if (attempt > 0) await io.sleep(15_000);
      snapshot = await inspectHouse(settings, opts, io);
      if (attempted.every((proposal) => confirmed(proposal, snapshot))) break;
    }
    findings = classify(snapshot, settings, opts).findings;
    for (const proposal of attempted) {
      const fixed = confirmed(proposal, snapshot);
      const issue = proposal.finding;
      issue.status = fixed ? "ok" : "fail";
      issue.repair = { attempted: true, result: fixed ? "fixed" : "failed",
        detail: fixed ? (proposal.action === "setup" ? "Confirmed the device after setup."
          : proposal.mac === proposal.subject ? "Confirmed that power is on." : "Confirmed the device answered after the power change.")
          : "The recheck did not confirm the repair." };
    }
    const keys = new Set(completed.map((finding) => `${finding.id} ${finding.target}`));
    findings = findings.filter((finding) => !keys.has(`${finding.id} ${finding.target}`)).concat(completed);
  }

  return { devices: snapshot.rows.map(({ row }) => row), findings };
}
