#!/usr/bin/env node
import { createRequire } from "node:module";
import { Command, Option } from "commander";
import { parseCount } from "./cli/parse.js";
import { UsageError } from "./errors.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

// Exit cleanly when the reader closes the pipe early (`kasa doctor | head -1`).
// Without this, the next write raises an uncaught EPIPE, and the CLI dies with a
// stack trace and a non-zero exit. Any other stream error still propagates.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") process.exit(0);
    throw err;
  });
}

const program = new Command();

// Commander's own errors (a missing option, an unknown command) follow the output
// contract too: one JSON object on stderr when the output is JSON. This is set
// before any subcommand is added, because each subcommand copies it when created.
program.configureOutput({
  outputError: (text, write) => {
    const json = process.argv.includes("--json") || !process.stdout.isTTY;
    if (!json) return write(text);
    const message = text.replace(/^error: /, "").trim();
    write(JSON.stringify({ error: true, message, hint: "Run the command with --help to see its options." }) + "\n");
  },
});

// --json is declared once, here on the root. Commander still accepts it after a
// subcommand (`kasa whoami --json`), and each action merges
// `program.opts()` so the value reaches the handler. Declaring it again on a
// subcommand would bind each copy to its own command, and the handler would read
// whichever object is empty.
program
  .name("kasa")
  .description("Set up TP-Link Kasa plugs and list cloud devices")
  .version(version)
  .option("--json", "emit machine-readable JSON")
  .option("--read-only", "refuse any command that would change remote data")
  .option("--verbose", "emit diagnostic details");

// Running `kasa` bare should do the obvious thing: sign you in if you
// never have, and otherwise show what you can do.
program.action(async () => {
  const { isConfigured, loginCommand } = await import("./cli/commands/login.js");
  if (isConfigured()) {
    program.help();
    return;
  }
  const { reporter } = await import("./cli/output.js");
  reporter(program.opts()).note("Welcome to kasa. Let's connect your account.\n");
  await loginCommand(program.opts());
});

program
  .command("login")
  .description("Sign in")
  .option("--paste", "Enter the password in the terminal instead of a browser")
  .option("--email <address>", "TP-Link account email")
  .option("--email-code", "Enter the verification code if TP-Link requests it")
  .option("--force", "Sign in again, even if already signed in")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { loginCommand } = await import("./cli/commands/login.js");
    await loginCommand({ ...program.opts(), ...opts });
  });

program
  .command("logout")
  .description("Sign out and clear the stored credential")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { logoutCommand } = await import("./cli/commands/login.js");
    await logoutCommand({ ...program.opts(), ...opts });
  });

program
  .command("doctor")
  .description("Check the install, local devices and TP-Link cloud status")
  .option("--install", "Check only the local install, with no network access")
  .option("--repair", "Repair available device problems")
  .option("--wait <seconds>", "Wait for a person to put the plug in setup mode", parseCount)
  .option("--device <id>", "Limit the check to one device by name, MAC or address")
  .option("--address <ip>", "Last known local address for the selected MAC address")
  .option("--model <name>", "Model for the selected MAC address when the device is offline")
  .option("--ssid <name>", "Destination Wi-Fi network for the selected MAC address")
  .addOption(new Option("--repair-action <action>", "Request one repair for the selected device")
    .choices(["setup", "turn-on", "power-cycle"]))
  .option("--yes", "Confirm repairs without prompting")
  .option("--dry-run", "Report repairs without changing any device")
  .action(async (opts) => {
    const { doctorCommand } = await import("./cli/commands/doctor.js");
    await doctorCommand({ ...program.opts(), ...opts });
  });

const configCmd = program
  .command("config")
  .description("Inspect and change the settings file");

configCmd
  .command("path")
  .description("Print where the settings file lives")
  .action(async (opts) => {
    const { configPath } = await import("./cli/commands/config.js");
    await configPath({ ...program.opts(), ...opts });
  });

configCmd
  .command("show")
  .description("Validate the settings file and print it")
  .action(async (opts) => {
    const { configShow } = await import("./cli/commands/config.js");
    await configShow({ ...program.opts(), ...opts });
  });

configCmd
  .command("set <name> <value>")
  .description("Set one setting, for example `config set readOnly true`")
  .action(async (name: string, value: string, opts) => {
    const { configSet } = await import("./cli/commands/config.js");
    await configSet(name, value, { ...program.opts(), ...opts });
  });

configCmd
  .command("unset <name>")
  .description("Remove one setting")
  .action(async (name: string, opts) => {
    const { configUnset } = await import("./cli/commands/config.js");
    await configUnset(name, { ...program.opts(), ...opts });
  });

program
  .command("auth")
  .description("Manage the stored API key from a script")
  .option("--status", "Show current auth status (default)")
  .option("--login", "Store an API key")
  .option("--logout", "Clear the stored API key")
  .option("--api-key <key>", "JSON with email and password to store; - reads it from standard input")
  .option("--account <name>", "Named account (default: default)")
  .action(async (opts) => {
    const { authCommand } = await import("./cli/commands/auth.js");
    await authCommand({ ...program.opts(), ...opts });
  });

program
  .command("whoami")
  .description("Check the saved TP-Link account")
  .option("--account <name>", "Named account (default: default)")
  .option("--base-url <url>", "API base URL")
  .action(async (opts) => {
    const { whoamiCommand } = await import("./cli/commands/whoami.js");
    await whoamiCommand({ ...program.opts(), ...opts });
  });

program
  .command("cloud")
  .description("List devices and their cloud connection status")
  .option("--account <name>", "Named account (default: default)")
  .option("--base-url <url>", "TP-Link cloud base URL")
  .option("--email-code", "Enter the verification code if TP-Link requests it")
  .option("--legacy", "Use the older account device list")
  .option("--index <number>", "Read a device list page starting at this index", parseCount)
  .option("--limit <number>", "Set the device list page size", parseCount)
  .action(async (opts) => {
    const { cloudCommand } = await import("./cli/commands/cloud.js");
    await cloudCommand({ ...program.opts(), ...opts });
  });

program
  .command("state <mac-or-ip>")
  .description("Read a Kasa device's local power state")
  .option("--account <name>", "Use a specific stored account")
  .action(async (target: string, opts) => {
    const { stateCommand } = await import("./cli/commands/power.js");
    await stateCommand(target, { ...program.opts(), ...opts });
  });

program.command("devices")
  .description("List Kasa devices with local and cloud status")
  .option("--account <name>", "Use a specific stored account")
  .action(async (opts) => {
    const { devicesCommand } = await import("./cli/commands/devices.js");
    await devicesCommand(undefined, { ...program.opts(), ...opts });
  });

program.command("status <device>")
  .description("Read one Kasa device by name, MAC address or IP address")
  .option("--account <name>", "Use a specific stored account")
  .action(async (device: string, opts) => {
    const { devicesCommand } = await import("./cli/commands/devices.js");
    await devicesCommand(device, { ...program.opts(), ...opts });
  });

program.command("features")
  .description("List the supported device feature operations")
  .action(async () => (await import("./cli/commands/features.js")).featuresCommand(program.opts()));

program.command("feature <device> <operation>")
  .description("Read or change a supported device feature")
  .option("--data <json>", "Pass validated settings as JSON, @file or - for standard input")
  .option("--data-file <path>", "Read validated settings from a JSON file")
  .option("--account <name>", "Use a specific stored account")
  .option("--via-cloud", "Send the operation through TP-Link cloud")
  .option("--child <id>", "Select a verified child device on a local SMART hub")
  .option("--dry-run", "Preview a write without contacting the device")
  .option("--yes", "Confirm a device write")
  .action(async (device: string, operation: string, opts) => {
    const { featureCommand } = await import("./cli/commands/features.js");
    await featureCommand(device, operation, { ...program.opts(), ...opts });
  });

program.command("unbind <device>")
  .description("Remove a device from the TP-Link account (destructive)")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview account removal")
  .option("--yes", "Confirm account removal")
  .action(async (device: string, opts) => {
    const { unbindCommand } = await import("./cli/commands/features.js");
    await unbindCommand(device, { ...program.opts(), ...opts });
  });

program.command("automations <operation> [id]")
  .description("List, save, run or delete automations, or list automation targets")
  .option("--data <json>", "Pass validated settings as JSON, @file or - for standard input")
  .option("--data-file <path>", "Read validated settings from a JSON file")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (operation: string, id: string | undefined, opts) => {
    const { automationsCommand } = await import("./cli/commands/automations.js");
    await automationsCommand(operation, id, { ...program.opts(), ...opts });
  });

program.command("scenes <operation> [id]")
  .description("List, save, run or delete manual scenes in TP-Link cloud")
  .option("--data <json>", "Pass scene settings as JSON, @file or - for standard input")
  .option("--data-file <path>", "Read scene settings from a JSON file")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (operation: string, id: string | undefined, opts) => {
    const { automationsCommand } = await import("./cli/commands/automations.js");
    await automationsCommand(operation, id, { ...program.opts(), ...opts, scenesOnly: true });
  });

program.command("schedules <operation> <device-id> [rule-id]")
  .description("List, add, edit or delete device schedules in TP-Link cloud")
  .option("--data <json>", "Pass schedule settings as JSON, @file or - for standard input")
  .option("--data-file <path>", "Read schedule settings from a JSON file")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (operation: string, deviceId: string, ruleId: string | undefined, opts) => {
    const { schedulesCommand } = await import("./cli/commands/schedules.js");
    await schedulesCommand(operation, deviceId, ruleId, { ...program.opts(), ...opts });
  });

program.command("firmware <operation> <device>")
  .description("Check firmware, show release history or request an update through TP-Link cloud")
  .option("--legacy", "Use the older firmware release service")
  .option("--versions", "Request all firmware versions from TP-Link")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the firmware update")
  .option("--yes", "Confirm the firmware update")
  .action(async (operation: string, device: string, opts) => {
    const { firmwareCommand } = await import("./cli/commands/firmware.js");
    await firmwareCommand(operation, device, { ...program.opts(), ...opts });
  });

program.command("app-call <action> [operation]")
  .description("List, describe or run TP-Link app requests and manage saved replies and signing keys")
  .option("--account <name>", "Use a specific stored account")
  .option("--data <json>", "Read path, query, header and body fields from JSON, @file or standard input")
  .option("--data-file <path>", "Read request fields from a JSON file")
  .option("--save-as <name>", "Save the private reply in the credential store")
  .option("--file <path>", "Attach a file when the app operation accepts one")
  .option("--dry-run", "Preview the request without contacting TP-Link")
  .option("--yes", "Confirm an app request that may change data")
  .action(async (action: string, operation: string | undefined, opts) => {
    const { appCall } = await import("./cli/commands/app-call.js");
    await appCall(action, operation, { ...program.opts(), ...opts });
  });

program.command("app-read <operation> [cloud-id]")
  .description("Read supported device, room and automation information from TP-Link")
  .option("--account <name>", "Use a specific stored account")
  .option("--data <json>", "Read validated query fields from JSON, @file or standard input")
  .option("--data-file <path>", "Read query fields from a JSON file")
  .action(async (operation: string, target: string | undefined, opts) => {
    const { appRead } = await import("./cli/commands/app-read.js");
    await appRead(operation, target, { ...program.opts(), ...opts });
  });

program.command("app-write <operation> [cloud-id]")
  .description("Change supported room, device order and automation settings in TP-Link cloud")
  .option("--room <id>", "Cloud room ID")
  .option("--rule <id>", "Cloud rule ID")
  .option("--account <name>", "Use a specific stored account")
  .option("--data <json>", "Pass validated settings as JSON, @file or standard input")
  .option("--data-file <path>", "Read settings from a JSON file")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (operation: string, target: string | undefined, opts) => {
    const { appWrite } = await import("./cli/commands/app-write.js");
    await appWrite(operation, target, { ...program.opts(), ...opts });
  });

program.command("pair <device> <homekit-or-matter>")
  .description("Pair with an external HomeKit or Matter controller")
  .requiredOption("--controller <path>", "Full path to a controller that reads pairing data on standard input")
  .option("--open-window", "Open a new Matter pairing window before handing off")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview pairing")
  .option("--yes", "Confirm pairing")
  .action(async (device: string, ecosystem: string, opts) => {
    const { pairCommand } = await import("./cli/commands/pair.js");
    await pairCommand(device, ecosystem, { ...program.opts(), ...opts });
  });

program.command("sharing <operation> [device-or-invitation] [recipient]")
  .description("List, invite, accept, reject, revoke or leave a device share")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (operation: string, first: string | undefined, second: string | undefined, opts) => {
    const { sharingCommand } = await import("./cli/commands/sharing.js");
    await sharingCommand(operation, first, second, { ...program.opts(), ...opts });
  });

const groups = program.command("groups").description("Manage Kasa cloud groups");
groups.command("list")
  .description("List Kasa groups and their devices")
  .option("--account <name>", "Use a specific stored account")
  .action(async (opts) => {
    const { groupsCommand } = await import("./cli/commands/groups.js");
    await groupsCommand({ kind: "list" }, { ...program.opts(), ...opts });
  });

groups.command("create <name>")
  .description("Create a cloud group with selected devices")
  .requiredOption("--device <mac-or-name...>", "Devices to include")
  .option("--home <id-or-name>", "Home for the group")
  .option("--room <id-or-name>", "Place the group in an existing room")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (name: string, opts) => {
    const { groupsCommand } = await import("./cli/commands/groups.js");
    await groupsCommand({ kind: "create", name, devices: opts.device, home: opts.home, room: opts.room },
      { ...program.opts(), ...opts });
  });

for (const kind of ["add", "remove"] as const) {
  groups.command(`${kind} <group> <device>`)
    .description(kind === "add" ? "Add a device to a cloud group" : "Remove a device from a cloud group")
    .option("--account <name>", "Use a specific stored account")
    .option("--dry-run", "Preview the cloud change")
    .option("--yes", "Confirm the cloud change")
    .action(async (group: string, device: string, opts) => {
      const { groupsCommand } = await import("./cli/commands/groups.js");
      await groupsCommand({ kind, group, device }, { ...program.opts(), ...opts });
    });
}

groups.command("delete <group>")
  .description("Delete a cloud group")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (group: string, opts) => {
    const { groupsCommand } = await import("./cli/commands/groups.js");
    await groupsCommand({ kind: "delete", group }, { ...program.opts(), ...opts });
  });

groups.command("rename <group> <name>")
  .description("Rename a cloud group")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (group: string, name: string, opts) => {
    const { groupsCommand } = await import("./cli/commands/groups.js");
    await groupsCommand({ kind: "rename", group, name }, { ...program.opts(), ...opts });
  });

groups.command("move <group> <room>")
  .description("Move a cloud group to another room")
  .option("--home <id-or-name>", "Home for the destination room")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (group: string, room: string, opts) => {
    const { groupsCommand } = await import("./cli/commands/groups.js");
    await groupsCommand({ kind: "move", group, room, home: opts.home }, { ...program.opts(), ...opts });
  });

groups.command("presets <group>")
  .description("Read a group's light presets")
  .option("--account <name>", "Use a specific stored account")
  .action(async (group: string, opts) => {
    const { groupsCommand } = await import("./cli/commands/groups.js");
    await groupsCommand({ kind: "presets", group }, { ...program.opts(), ...opts });
  });

for (const kind of ["on", "off", "presets-set"] as const) {
  const action = groups.command(`${kind} <group>`)
    .description(kind === "presets-set" ? "Replace a group's light presets" : `Turn a group ${kind}`)
    .option("--account <name>", "Use a specific stored account")
    .option("--dry-run", "Preview the cloud change")
    .option("--yes", "Confirm the cloud change");
  if (kind === "presets-set") action
    .option("--data <json>", "Read validated JSON settings, @file or - for standard input")
    .option("--data-file <path>", "Read validated settings from a JSON file");
  action.action(async (group: string, opts) => {
    const { groupsCommand } = await import("./cli/commands/groups.js");
    await groupsCommand({ kind, group }, { ...program.opts(), ...opts });
  });
}

const rooms = program.command("rooms").description("Manage rooms and device placement");
rooms.command("list")
  .description("List rooms in TP-Link cloud")
  .option("--home <id-or-name>", "Show rooms in one home")
  .option("--account <name>", "Use a specific stored account")
  .action(async (opts) => {
    const { roomsCommand } = await import("./cli/commands/rooms.js");
    await roomsCommand({ kind: "list" }, { ...program.opts(), ...opts });
  });
const roomDescriptions = {
  create: "Create a room in TP-Link cloud",
  rename: "Rename a room in TP-Link cloud",
  move: "Move a device to another room",
  delete: "Delete a room in TP-Link cloud",
} as const;
for (const kind of ["create", "rename", "move", "delete"] as const) {
  const extra = kind === "rename" ? " <name>" : kind === "move" ? " <device>" : "";
  const cmd = rooms.command(`${kind} <room>${extra}`)
    .description(roomDescriptions[kind])
    .option("--home <id-or-name>", "Choose a home")
    .option("--account <name>", "Use a specific stored account")
    .option("--dry-run", "Preview the cloud change")
    .option("--yes", "Confirm the cloud change");
  if (kind === "rename" || kind === "move") {
    cmd.action(async (room: string, value: string, opts) => {
      const { roomsCommand } = await import("./cli/commands/rooms.js");
      const action = kind === "rename" ? { kind, room, name: value } : { kind, room, device: value };
      await roomsCommand(action, { ...program.opts(), ...opts });
    });
  } else {
    cmd.action(async (room: string, opts) => {
      const { roomsCommand } = await import("./cli/commands/rooms.js");
      await roomsCommand({ kind, room }, { ...program.opts(), ...opts });
    });
  }
}

program.command("rename <device> <name>")
  .description("Change a device name in TP-Link cloud")
  .option("--account <name>", "Use a specific stored account")
  .option("--dry-run", "Preview the cloud change")
  .option("--yes", "Confirm the cloud change")
  .action(async (device: string, name: string, opts) => {
    const { renameCommand } = await import("./cli/commands/groups.js");
    await renameCommand(device, name, { ...program.opts(), ...opts });
  });

for (const action of ["on", "off", "blink"] as const) {
  program
    .command(`${action} <device>`)
    .description(action === "blink" ? "Cycle a plug output three times (destructive)"
      : `Turn a plug or switch ${action} (destructive)`)
    .option("--account <name>", "Named TP-Link account (default: default)")
    .option("--via-cloud", "Send on or off through TP-Link cloud")
    .option("--dry-run", "Show the power change without contacting the device")
    .option("--yes", "Confirm the power change without prompting")
    .action(async (device: string, opts) => {
      if (opts.viaCloud && action === "blink") throw new UsageError("Blink requires a local connection.");
      if (opts.viaCloud) {
        const { featureCommand } = await import("./cli/commands/features.js");
        await featureCommand(device, "output-set", { ...program.opts(), ...opts,
          data: JSON.stringify({ on: action === "on" }) });
        return;
      }
      const { powerCommand } = await import("./cli/commands/power.js");
      await powerCommand(action, device, { ...program.opts(), ...opts });
    });
}

program.command("wifi-networks <device>")
  .description("Read nearby Wi-Fi networks from a connected Kasa device")
  .option("--account <name>", "Use a specific stored account")
  .action(async (device: string, opts) => {
    const { wifiNetworksCommand } = await import("./cli/commands/setup.js");
    await wifiNetworksCommand(device, { ...program.opts(), ...opts });
  });

program
  .command("scan")
  .description("Read Wi-Fi networks or capabilities from a device in setup mode")
  .option("--capabilities", "Read setup capabilities instead of Wi-Fi networks")
  .requiredOption("--mac <address>", "MAC address printed on the plug")
  .option("--model <name>", "EP25 or KS225 (default: EP25)")
  .option("--account <name>", "Named account for KLAP setup")
  .option("--host <address>", "Plug setup address (default: 192.168.0.1)")
  .option("--wait <seconds>", "Time to wait for the setup hotspot (default: 120)", parseCount)
  .action(async (opts) => {
    const { scanCommand } = await import("./cli/commands/setup.js");
    await scanCommand({ ...program.opts(), ...opts });
  });

program
  .command("setup <ssid>")
  .description("Join a factory-default EP25 or KS225 to Wi-Fi (destructive)")
  .requiredOption("--mac <address>", "MAC address printed on the plug")
  .option("--model <name>", "EP25 or KS225 (default: EP25)")
  .option("--host <address>", "Plug setup address (default: 192.168.0.1)")
  .option("--wait <seconds>", "Time to wait for the setup hotspot (default: 120)", parseCount)
  .option("--account <name>", "Named account (default: default)")
  .option("--dry-run", "Preview without contacting the plug")
  .option("--yes", "Confirm the Wi-Fi change without prompting")
  .action(async (ssid: string, opts) => {
    const { setupCommand } = await import("./cli/commands/setup.js");
    await setupCommand(ssid, { ...program.opts(), ...opts });
  });

program.command("wifi-move <device> <ssid>")
  .description("Move a connected plug or switch to another WPA2 network (destructive)")
  .option("--account <name>", "Named account (default: default)")
  .option("--dry-run", "Preview without contacting the device")
  .option("--yes", "Confirm the Wi-Fi change")
  .action(async (target: string, ssid: string, opts) => {
    const { wifiMoveCommand } = await import("./cli/commands/setup.js");
    await wifiMoveCommand(target, ssid, { ...program.opts(), ...opts });
  });

program
  .command("wifi-password <ssid>")
  .description("Save the Wi-Fi password for setup")
  .option("--remove", "Remove the saved password")
  .action(async (ssid: string, opts) => {
    const { wifiPasswordCommand } = await import("./cli/commands/setup.js");
    await wifiPasswordCommand(ssid, { ...program.opts(), ...opts });
  });

program.parseAsync(process.argv).catch(async (error: unknown) => {
  const { resolveFormat } = await import("./cli/output.js");
  const { InterruptedError, safeErrorMessage } = await import("./errors.js");

  // Ctrl-C at a prompt: a person is at the terminal and knows why it stopped.
  if (error instanceof InterruptedError) {
    console.error(error.message);
    process.exitCode = 130;
    return;
  }

  const raw = error instanceof Error ? error.message : String(error);
  const message = safeErrorMessage(raw);
  // Login and config failures carry a next step. Printing the cause without it
  // leaves the user guessing.
  const rawHint = (error as { hint?: unknown })?.hint;
  const hint = typeof rawHint === "string" && rawHint ? rawHint : undefined;

  // --verbose adds the stack. In json it goes INSIDE the envelope, not as a
  // second stderr write, so stderr stays parseable as one object.
  const verbose = Boolean(program.opts().verbose);
  const stack = verbose && error instanceof Error ? error.stack : undefined;

  if (resolveFormat(program.opts()) === "json") {
    console.error(
      JSON.stringify({
        error: true,
        message,
        ...(hint ? { hint } : {}),
        ...(stack ? { stack: safeErrorMessage(stack) } : {}),
      })
    );
  } else {
    console.error(`Error: ${message}`);
    if (hint) console.error(hint);
    if (stack) console.error(safeErrorMessage(stack));
  }

  // exitCode, not process.exit: exit() can cut off output still buffered for a pipe.
  process.exitCode = 1;
});
