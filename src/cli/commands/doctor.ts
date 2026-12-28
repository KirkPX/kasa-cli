// `kasa doctor` diagnoses the local install: runtime, whether the command
// is reachable, the settings file, the credential store and whether a key exists.
// It never prints the secret itself, and it reports problems without stopping.

import { createRequire } from "node:module";
import { accessSync, constants, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pc from "picocolors";
import { setTimeout as delay } from "node:timers/promises";
import { localHost, macAddress } from "../../kasa-discovery.js";
import { KasaLan } from "../../client-lan.js";
import type { KasaAccount } from "../../client-cloud.js";
import { diagnoseHouse, type DoctorOptions, type Finding } from "../../diagnose-home.js";
import { UsageError } from "../../errors.js";
import { credentialsFilePath, getCredentialStoreInfo } from "../../auth.js";
import { getConfigPath, resolveConfig } from "../../config.js";
import { loadSettings, type Settings } from "../../settings.js";
import { reporter } from "../output.js";
import { assertWritable, confirmDestructive } from "../guardrails.js";
import { readAccount } from "./cloud.js";
import { inventoryReader } from "./devices.js";
import { performSetup } from "./setup.js";

const COMMAND = "kasa";
const PACKAGE = "kasa-cli";

type CheckResult = {
  name: string;
  ok: boolean;
  value: string;
  fix?: string[];
};

export async function doctorCommand(
  opts: DoctorOptions & { install?: boolean; verbose?: boolean } = {}
): Promise<void> {
  const r = reporter(opts);
  if (!opts.install) {
    if ((opts.address || opts.model || opts.ssid || opts.repairAction) && !opts.device) {
      throw new UsageError("Use --device with --address, --model, --ssid or --repair-action.");
    }
    if (opts.address || opts.model || opts.ssid) macAddress(opts.device!);
    if (opts.address) localHost(opts.address);
    if (opts.wait !== undefined && (opts.wait < 1 || opts.wait > 3600)) {
      throw new UsageError("Use a wait from 1 to 3600 seconds.");
    }
    if ((opts.wait !== undefined || opts.dryRun || opts.yes) && !opts.repair) {
      throw new UsageError("Use --repair with --wait, --dry-run or --yes.");
    }
  }
  let blocked: string | undefined;
  if (opts.repair && !opts.install) {
    try { assertWritable(opts); }
    catch { blocked = "Read-only mode or invalid settings prevented repairs."; }
  }
  const pathCheck = commandOnPathCheck();
  const checks: CheckResult[] = [
    { name: "Node.js", ok: isSupportedNode(), value: process.version },
    { name: "Platform", ok: true, value: `${process.platform}/${process.arch}` },
    pathCheck,
  ];

  // Doctor exists to diagnose problems, so a broken settings file is a result
  // here and not a crash. The checks below carry on as if the file were empty.
  let settings: Settings = {};
  try {
    settings = loadSettings();
    checks.push({ name: "Config file", ok: true, value: getConfigPath() });
  } catch (error) {
    checks.push({
      name: "Config file",
      ok: false,
      value: getConfigPath(),
      fix: [(error as Error).message],
    });
  }

  const cfg = resolveConfig({ verbose: opts.verbose }, settings);
  let origin = "";
  try { origin = new URL(cfg.baseUrl).origin; } catch { /* Report invalid URL below. */ }
  checks.push({ name: "Base URL", ok: Boolean(origin), value: origin || "invalid URL" });
  let account: KasaAccount | undefined;
  let accountError: unknown;
  try { account = readAccount(cfg); } catch (error) { accountError = error; }
  checks.push({
    name: "API key",
    ok: Boolean(account),
    value: account ? "present" : accountError instanceof Error ? accountError.message : "Unavailable.",
  });
  checks.push(credentialStoreCheck());

  const pretty = checks
    .flatMap((check) => [
      `${check.ok ? pc.green("OK  ") : pc.yellow("WARN")} ${check.name}: ${check.value}`,
      ...(check.fix ?? []).map((line) => `     ${pc.dim(line)}`),
    ])
    .join("\n");

  const installFindings: Finding[] = checks.filter((c) => !c.ok).map((c) => ({
    id: `kasa.${c.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    target: "install",
    status: c.name === "API key" || c.name === "Credential store" ? "warn" : "fail",
    summary: `${c.name} needs attention.`,
    fix: { by: "none", action: "", risk: "low" },
    repair: { attempted: false, result: "skipped", detail: "" },
  }));
  if (!opts.install) {
    const timeout = Math.min(cfg.timeoutMs ?? 2500, 8000);
    const connect = (device: Parameters<typeof KasaLan.connect>[0]) => {
      if (device.protocol !== "XOR" && accountError) throw accountError;
      return KasaLan.connect(device, account, timeout);
    };
    const result = await diagnoseHouse(settings, opts, {
      ...inventoryReader(cfg, opts.address ? { ...settings, discovery: "direct" } : settings, r),
      confirm: async (message) => {
        const answer = await confirmDestructive(message, opts);
        return answer.confirmed ? "yes" : answer.reason;
      },
      setPower: async (device, on) => {
        const session = await connect(device);
        await session.read();
        await session.setPower(on);
      },
      setup: (mac, network, wait, onWrite, model) => performSetup(network, { mac, wait, model }, () => {}, onWrite),
      sleep: delay,
      note: r.warn,
    }, blocked);
    const findings = [...installFindings, ...result.findings];
    const ok = findings.every((f) => f.status !== "fail");
    const clean = (s: string) => s.replace(/[\p{C}]/gu, " ");
    const lines = findings.map((f) =>
      `${f.status.toUpperCase()}  ${clean(f.summary)}${f.fix.by === "person" && f.fix.step ? ` ${clean(f.fix.step)}` : ""}` +
      (f.repair.detail ? ` ${clean(f.repair.detail)}` : ""));
    r.result({ ok, cli: COMMAND, checkedAt: new Date().toISOString(), checks, devices: result.devices, findings },
      [pretty, ...lines].join("\n"));
    if (!ok) process.exitCode = 1;
    return;
  }
  r.result({ ok: checks.every((c) => c.ok), cli: COMMAND, checkedAt: new Date().toISOString(), checks, devices: [], findings: installFindings }, pretty);

  // The closing verdict for `npm run setup` goes to stderr: it is a message
  // about the install, not part of doctor's result, so it must not go into a
  // pipe. It still shows in a terminal, in both formats.
  if (opts.install) {
    if (pathCheck.ok) {
      r.warn("\n" + pc.green("Installed.") + " Next: " + pc.cyan(`${COMMAND} login`));
    } else {
      r.warn(
        "\n" +
          pc.yellow(`Almost there — the \`${COMMAND}\` command is not reachable yet.`) +
          "\nDo this, then run " +
          pc.cyan(`${COMMAND} login`) +
          ":\n" +
          (pathCheck.fix ?? []).map((line) => `  ${line}`).join("\n")
      );
    }
  }
}

function credentialStoreCheck(): CheckResult {
  const store = getCredentialStoreInfo();
  let keyringInstalled = false;
  try {
    createRequire(import.meta.url).resolve("@napi-rs/keyring");
    keyringInstalled = true;
  } catch {
    // not installed, or not loadable on this platform
  }

  let value: string;
  if (store.kind === "file") {
    value = `no keychain here (credentials persist in ${credentialsFilePath()})`;
  } else if (keyringInstalled && store.kind === "keyring") {
    value = `OS keychain (or ${credentialsFilePath()} where the keychain is closed, as over SSH)`;
  } else {
    value = "in memory (credentials do not persist; use KASA_API_KEY for automation)";
  }
  return { name: "Credential store", ok: store.persistent, value };
}

/**
 * Is the command actually runnable by name?
 *
 * The CLI cannot report this failure when it is run by name: if the command is
 * missing, the shell prints an error and nothing here ever runs. So `npm run
 * doctor` calls this through Node directly, which works before the command resolves.
 */
export function commandOnPathCheck(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  // argv[1] is the entry script, which is what the installed command links to.
  // The module path is not usable here: the bundler splits the code, so
  // import.meta.url points at a chunk that no installed command references.
  ownEntry: string = process.argv[1] ?? fileURLToPath(import.meta.url)
): CheckResult {
  const name = `${COMMAND} on PATH`;
  const found = findCommandOnPath(COMMAND, env, platform);

  if (!found) {
    return {
      name,
      ok: false,
      value: `not found — the \`${COMMAND}\` command will not be recognised yet`,
      fix:
        platform === "win32"
          ? [
              "`npm link` writes its launcher scripts to %APPDATA%\\npm.",
              "Open a NEW terminal — an existing one keeps the old PATH.",
              "Still missing? Check that directory is on your PATH:",
              "  npm config get prefix",
              "  $env:PATH -split ';' | Select-String 'npm'",
            ]
          : [
              "Run `npm link` in the repo, then open a new terminal.",
              "Still missing? Check npm's bin directory is on your PATH:",
              "  npm config get prefix    # binaries are in <prefix>/bin",
            ],
    };
  }

  // Finding a command of this name is not enough. Another tool of the same name
  // earlier on PATH wins, and the user gets its errors while believing they
  // are running this one.
  if (!pointsAtUs(found, ownEntry, platform)) {
    return {
      name,
      ok: false,
      value: `shadowed — \`${COMMAND}\` runs ${found}, which is not this CLI`,
      fix: [
        "Another program of the same name comes first on your PATH.",
        "If you already fixed your PATH, open a NEW terminal — this one",
        "still has the PATH it started with.",
        "Otherwise put npm's bin directory ahead of the other program.",
        `This CLI lives at ${ownEntry}`,
      ],
    };
  }

  return { name, ok: true, value: found };
}

/** Does the command on PATH actually lead back to this build? */
function pointsAtUs(found: string, ownEntry: string, platform: NodeJS.Platform): boolean {
  try {
    if (realpathSync(found) === realpathSync(ownEntry)) return true;
  } catch {
    // fall through to the Windows check
  }

  // npm writes .cmd and .ps1 wrapper scripts on Windows rather than symlinks, so
  // there is no path to compare. Read the wrapper and look for the package.
  if (platform === "win32") {
    try {
      return readFileSync(found, "utf-8").includes(PACKAGE);
    } catch {
      return false;
    }
  }

  return false;
}

function findCommandOnPath(
  name: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform
): string | null {
  // Windows resolves a bare name through PATHEXT, and npm writes several
  // wrappers. Any one of them makes the command work.
  const candidates =
    platform === "win32" ? [`${name}.cmd`, `${name}.ps1`, `${name}.exe`, name] : [name];

  const dirs = (env.PATH ?? "").split(path.delimiter).filter(Boolean);

  for (const dir of dirs) {
    for (const candidate of candidates) {
      const full = path.join(dir, candidate);
      try {
        accessSync(full, platform === "win32" ? constants.F_OK : constants.X_OK);
        return full;
      } catch {
        // keep looking
      }
    }
  }

  return null;
}

/** The versions named by `engines` in package.json. The build tools need them. */
export function isSupportedNode(version: string = process.version): boolean {
  const [major = 0, minor = 0] = version.replace(/^v/, "").split(".").map(Number);
  if (major === 22) return minor >= 18;
  if (major === 24) return minor >= 11;
  return major >= 26;
}
