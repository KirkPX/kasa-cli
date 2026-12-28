import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { ConfigError, InterruptedError, TimeoutError } from "./errors.js";

const exec = promisify(execFile);
type Connection = { ssid: string; profile: string };
export type Wifi = {
  current(): Promise<Connection | undefined>;
  join(ssid: string): Promise<void>;
  restore(connection: Connection): Promise<void>;
  ready(): boolean;
  dispose(): Promise<void>;
};

async function run(file: string, args: string[], optional = false): Promise<string> {
  try {
    return (await exec(file, args, {
      timeout: 8000, windowsHide: true, env: { ...process.env, LC_ALL: "C" },
    })).stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ConfigError(`The Wi-Fi tool ${file} is unavailable.`,
        "This command needs a Wi-Fi adapter and permission to join a network.");
    }
    if (optional) return "";
    throw new ConfigError("The operating system refused the Wi-Fi command.",
      "Check that Wi-Fi is enabled and this account can change networks.");
  }
}

async function macWifi(): Promise<Wifi> {
  const setup = "/usr/sbin/networksetup";
  const ports = await run(setup, ["-listallhardwareports"]);
  const iface = ports.match(/Hardware Port: (?:Wi-Fi|AirPort)\s*\nDevice: (en\d+)/)?.[1];
  if (!iface) throw new ConfigError("No Wi-Fi adapter was found.");
  const connect = async (ssid: string) => { await run(setup, ["-setairportnetwork", iface, ssid], true); };
  return {
    async current() {
      const summary = await run("/usr/sbin/ipconfig", ["getsummary", iface], true);
      const ssid = summary.match(/^\s*SSID\s*:\s*(.+)$/m)?.[1];
      return ssid ? { ssid, profile: ssid } : undefined;
    },
    join: connect,
    restore: ({ profile }) => connect(profile),
    ready: () => hasWifiAddress(iface),
    async dispose() {},
  };
}

// NetworkManager's terse escaping makes a colon in an SSID or profile unambiguous.
function nmFields(line: string): string[] {
  return (line.match(/(?:\\.|[^:\\])+|(?<=^|:)(?=:|$)/g) ?? [])
    .map((field) => field.replace(/\\(.)/g, "$1"));
}

async function linuxWifi(): Promise<Wifi> {
  const devices = await run("nmcli", ["-t", "-f", "DEVICE,TYPE,STATE", "device"]);
  const rows = devices.split("\n").map(nmFields).filter((row) => row[1] === "wifi");
  const iface = (rows.find((row) => row[2] === "connected") ?? rows[0])?.[0];
  if (!iface) throw new ConfigError("NetworkManager has no Wi-Fi adapter.");
  const profile = `Kasa setup ${process.pid}`;
  let attempted = false;
  return {
    async current() {
      const active = await run("nmcli", ["-t", "-f", "ACTIVE,SSID", "device", "wifi", "list",
        "ifname", iface, "--rescan", "no"], true);
      const saved = await run("nmcli", ["-g", "GENERAL.CONNECTION", "device", "show", iface], true);
      const ssid = active.split("\n").map(nmFields).find((row) => row[0] === "yes")?.[1];
      return ssid && saved.trim() ? { ssid, profile: saved.trim() } : undefined;
    },
    async join(ssid) {
      attempted = true;
      await run("nmcli", ["--wait", "5", "device", "wifi", "connect", ssid, "ifname", iface, "name", profile], true);
    },
    async restore(original) {
      await run("nmcli", ["--wait", "6", "connection", "up", "id", original.profile, "ifname", iface], true);
    },
    ready: () => hasWifiAddress(iface),
    async dispose() {
      if (attempted) await run("nmcli", ["connection", "delete", "id", profile], true);
    },
  };
}

async function windowsWifi(): Promise<Wifi> {
  const wlan = (args: string[], optional = false) => run("netsh.exe", ["wlan", ...args], optional);
  const initial = await wlan(["show", "interfaces"]);
  const iface = initial.match(/^\s*Name\s*:\s*(.+)$/m)?.[1]?.trim();
  if (!iface) throw new ConfigError("No Windows Wi-Fi adapter could be selected.");
  const profile = `Kasa setup ${process.pid}`;
  let folder: string | undefined;
  return {
    async current() {
      const state = await wlan(["show", "interfaces"], true);
      const ssid = state.match(/^\s*SSID\s*:\s*(.+)$/m)?.[1]?.trimEnd();
      const name = state.match(/^\s*Profile\s*:\s*(.+)$/m)?.[1]?.trimEnd();
      return ssid && name ? { ssid, profile: name } : undefined;
    },
    async join(ssid) {
      if (!folder) {
        folder = await mkdtemp(join(tmpdir(), "kasa-wifi-"));
        const file = join(folder, "setup.xml");
        const hex = Buffer.from(ssid).toString("hex");
        await writeFile(file, `<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${profile}</name><SSIDConfig><SSID><hex>${hex}</hex></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>manual</connectionMode><MSM><security><authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption></security></MSM></WLANProfile>`);
        await wlan(["add", "profile", `filename=${file}`, `interface=${iface}`, "user=current"]);
      }
      await wlan(["connect", `name=${profile}`, `ssid=${ssid}`, `interface=${iface}`], true);
    },
    async restore(original) {
      await wlan(["connect", `name=${original.profile}`, `interface=${iface}`], true);
    },
    ready: () => hasWifiAddress(iface),
    async dispose() {
      if (!folder) return;
      try {
        await wlan(["delete", "profile", `name=${profile}`, `interface=${iface}`], true);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  };
}

async function openWifi(): Promise<Wifi> {
  if (process.platform === "darwin") return macWifi();
  if (process.platform === "linux") return linuxWifi();
  if (process.platform === "win32") return windowsWifi();
  throw new ConfigError("Automatic Wi-Fi setup is unavailable on this platform.");
}

function hasSetupAddress(host: string): boolean {
  return Object.values(networkInterfaces()).flat().some((entry) => {
    if (!entry || entry.internal || entry.family !== "IPv4") return false;
    const address = entry.address.split(".").map(Number);
    const target = host.split(".").map(Number);
    return entry.netmask.split(".").every((value, index) =>
      (address[index]! & Number(value)) === (target[index]! & Number(value)));
  });
}

function hasWifiAddress(iface: string): boolean {
  return (networkInterfaces()[iface] ?? []).some(({ family, internal, address }) =>
    family === "IPv4" && !internal && !address.startsWith("169.254.") && address !== "0.0.0.0");
}

async function restoreWifi(
  wifi: Wifi, original: Connection, wait: (ms: number) => Promise<unknown>, now: () => number,
): Promise<void> {
  const deadline = now() + 45_000;
  let retryAt = 0;
  for (;;) {
    const connected = (await wifi.current())?.ssid === original.ssid;
    if (connected && wifi.ready()) return;
    if (now() >= deadline) break;
    // Retry association only while disconnected. Once associated, wait for DHCP.
    if (!connected && now() >= retryAt) {
      await wifi.restore(original);
      retryAt = now() + 8000;
    }
    const remaining = deadline - now();
    if (remaining > 0) await wait(Math.min(1000, remaining));
  }
  throw new ConfigError("The computer could not return to its original Wi-Fi network within 45 seconds.",
    "Reconnect to your usual Wi-Fi and check whether the plug joined.");
}

/** Wait for setup mode, use the setup connection, and restore the saved network. */
export async function withSetupWifi<T>(
  mac: string,
  host: string,
  seconds: number,
  note: (message: string) => void,
  operation: (signal: AbortSignal) => Promise<T>,
  dependencies: {
    open(): Promise<Wifi>;
    hasAddress(host: string): boolean;
    now?: () => number;
    wait(ms: number, value?: undefined, options?: { signal?: AbortSignal }): Promise<unknown>;
  } = { open: openWifi, hasAddress: hasSetupAddress, wait: delay },
  model = "EP25",
): Promise<T> {
  const names = /^KS225(?:\(|$)/i.test(model) ? ["Switch", "Dimmer"] : ["Plug"];
  const hotspots = names.map((name) => `TP-LINK_Smart ${name}_${mac.slice(-4)}`);
  const now = dependencies.now ?? (() => performance.now());
  const wifi = await dependencies.open();
  const original = await wifi.current();
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  const waiting = () => dependencies.wait(1000, undefined, { signal: controller.signal });
  if (!original) {
    throw new ConfigError("The original Wi-Fi network could not be identified.",
      "Connect the computer to its usual Wi-Fi before starting setup.");
  }
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  let switched = false;
  try {
    note(`Put the device in Wi-Fi setup mode with its button. Waiting for ${hotspots.join(" or ")} for up to ${seconds} seconds.`);
    const end = now() + seconds * 1000;
    let next = 0;
    while (now() < end) {
      if (controller.signal.aborted) throw new InterruptedError();
      if (hotspots.includes((await wifi.current())?.ssid ?? "")) {
        if (dependencies.hasAddress(host)) return await operation(controller.signal);
      } else {
        switched = true;
        await wifi.join(hotspots[next % hotspots.length]!);
        next++;
      }
      await waiting();
    }
    throw new TimeoutError({ operation: `Wait for ${hotspots.join(" or ")}`, timeoutMs: seconds * 1000 });
  } catch (error) {
    if (controller.signal.aborted) throw new InterruptedError();
    throw error;
  } finally {
    try {
      if (switched) await restoreWifi(wifi, original, dependencies.wait, now);
    } finally {
      try {
        await wifi.dispose();
      } finally {
        process.off("SIGINT", interrupt);
        process.off("SIGTERM", interrupt);
      }
    }
  }
}
