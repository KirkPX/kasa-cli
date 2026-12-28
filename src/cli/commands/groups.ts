import { readCloudPower, setCloudPower, type CloudClient } from "../../client-cloud.js";
import type { AppClient } from "../../client-cloud.js";
import { GroupsClient, groupPresets, type CloudGroup, type GroupThing } from "../../client-groups.js";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { macAddress } from "../../kasa-discovery.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter, type Reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";
import { cloud, readAccount } from "./cloud.js";

type Options = GuardOptions & BodyOptions & { account?: string; baseUrl?: string };
type Device = Awaited<ReturnType<CloudClient["deviceCatalog"]>>[number];
type GroupAction =
  | { kind: "list" }
  | { kind: "create"; name: string; devices: string[]; home?: string; room?: string }
  | { kind: "add" | "remove"; group: string; device: string }
  | { kind: "rename"; group: string; name: string }
  | { kind: "move"; group: string; home?: string; room: string }
  | { kind: "on" | "off"; group: string }
  | { kind: "presets" | "presets-set"; group: string }
  | { kind: "delete"; group: string };

const clean = (name: string) => name.replace(/[\p{C}]/gu, " ");
const key = (name: string) => name.trim().normalize("NFC").toLowerCase();
const members = (group: CloudGroup) => (group.things ?? []).map(({ thingName }) => thingName);

function nameForWrite(value: string): string {
  const name = value.trim();
  if (name.length === 0 || /[\p{C}]/u.test(name)) throw new UsageError("Enter a valid name.");
  return name;
}

function displayGroup(group: CloudGroup, devices: Device[]) {
  return {
    id: group.id, name: group.name, homeId: group.familyId ?? null, roomId: group.roomId ?? null,
    devices: members(group).map((id) => {
      const found = devices.find((device) => device.id === id);
      return { id, name: found?.name ?? null, mac: found ? macAddress(found.mac) : null };
    }),
  };
}

function selectGroup(groups: CloudGroup[], selector: string): CloudGroup | undefined {
  const exact = groups.find((group) => group.id === selector);
  if (exact) return exact;
  const matches = groups.filter((group) => key(group.name) === key(selector));
  if (matches.length > 1) throw new ConfigError("More than one group has that name. Use the group ID.",
    "Run `kasa groups list` to see the groups and their devices.");
  return matches[0];
}

function selectDevice(devices: Device[], selector: string) {
  const isMac = /^(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}$|^[0-9a-f]{12}$/i.test(selector);
  const matches = devices.filter((device) =>
    isMac ? macAddress(device.mac) === macAddress(selector) : key(device.name) === key(selector));
  const found = matches[0];
  if (matches.length !== 1 || !found?.id) {
    throw new ConfigError("Could not identify one cloud device. Use its full MAC address from `kasa cloud`.");
  }
  return { ...found, id: found.id };
}

function groupThing(device: Device & { id: string }): GroupThing {
  return { thingName: device.id, deviceType: device.type ?? undefined,
    model: device.model, hwVer: device.hardware ?? undefined };
}

type Details = Record<string, unknown>;
type Change = { summary: string; outcome: string; details?: Details; apply?: () => Promise<Details> };

function unchangedMembership(before: CloudGroup, after: CloudGroup): boolean {
  return JSON.stringify(members(before).sort()) === JSON.stringify(members(after).sort());
}

async function runChange(change: Change, opts: Options, r: Reporter): Promise<void> {
  if (!change.apply || opts.dryRun) {
    printDryRun(dryRunSummary(Boolean(change.apply), change.summary), Boolean(opts.dryRun), r, change.details);
    return;
  }
  const answer = await confirmDestructive(change.summary, opts);
  if (!answer.confirmed) {
    const aborted = abortOutcome(answer.reason, "Cloud change cancelled.");
    r.result(aborted, aborted.hint ?? aborted.summary);
    if (!aborted.ok) process.exitCode = 1;
    return;
  }
  const result = await change.apply();
  printDryRun(dryRunSummary(true, change.outcome), false, r, result);
}

async function createGroup(action: Extract<GroupAction, { kind: "create" }>, rows: CloudGroup[],
  devices: Device[], client: GroupsClient, located: () => ReturnType<CloudClient["thingRegistry"]>): Promise<Change> {
  const name = nameForWrite(action.name);
  const existing = rows.filter((row) => key(row.name) === key(name));
  if (existing.length > 1) throw new ConfigError("More than one group already has that name.",
    "Run `kasa groups list` to see each group and its devices.");
  if (!action.devices.length) throw new UsageError("Choose at least one member with --device.");
  const chosen = [...new Map(action.devices.map((value) => {
    const selected = selectDevice(devices, value);
    return [selected.id, selected] as const;
  })).values()];
  const chosenIds = chosen.map((device) => device.id);
  const sameMembers = (row: CloudGroup) => members(row).length === chosenIds.length &&
    chosenIds.every((id) => members(row).includes(id));
  const [existingGroup] = existing;
  const noChange = (row: CloudGroup) => ({ summary: `Group "${clean(row.name)}" already has those devices.`,
    outcome: "", details: { group: displayGroup(row, devices) } });
  if (existingGroup && sameMembers(existingGroup) && !action.home && !action.room) return noChange(existingGroup);
  const homes = await client.homes();
  const places = action.home ? homes.filter((home) => home.id === action.home || key(home.name) === key(action.home!))
    : homes.length === 1 ? homes : homes.filter((home) => home.default);
  const [home] = places;
  if (!home || places.length !== 1) throw new ConfigError("Could not select one home. Pass --home with its name or ID.");
  let roomName = action.room;
  if (!roomName) {
    const registry = await located();
    const placements = chosenIds.map((id) => registry.get(id));
    const location = placements[0];
    if (location?.familyId === home.id && location.roomId &&
        placements.every((p) => p?.familyId === home.id && p.roomId === location.roomId)) roomName = location.roomId;
  }
  if (!roomName) throw new ConfigError("Choose an existing room with --room for the new group.");
  const rooms = (home.rooms ?? []).filter((room) => room.id === roomName || key(room.name) === key(roomName));
  const room = rooms[0];
  if (!room || rooms.length !== 1) throw new ConfigError("Could not identify one room in that home.");
  if (existingGroup) {
    if (sameMembers(existingGroup) && existingGroup.familyId === home.id && existingGroup.roomId === room.id) return noChange(existingGroup);
    throw new ConfigError("A group already has that name. Use the group ID to manage its devices.");
  }
  return {
    summary: `Create group "${clean(name)}" in room "${clean(room.name)}" with ${chosen.map(({ name }) => clean(name)).join(", ")}.`,
    outcome: `Created group "${clean(name)}".`,
    apply: async () => {
      const before = await client.list();
      if (before.some((row) => key(row.name) === key(name))) {
        throw new ConfigError("A group with that name appeared. Run `kasa groups list` before trying again.");
      }
      const id = await client.create(name, home.id, room.id, chosen.map(groupThing));
      const matches = (await client.list()).filter((row) => key(row.name) === key(name));
      const row = matches[0];
      if (matches.length !== 1 || !row || row.id !== id || !sameMembers(row) || row.familyId !== home.id ||
          row.roomId !== room.id) {
        throw new ConfigError("TP-Link did not confirm a single group with those devices.",
          "Run `kasa groups list` to check the result before trying again.");
      }
      return { group: displayGroup(row, devices) };
    },
  };
}

async function planGroupChange(action: Exclude<GroupAction, { kind: "list" | "create" }>,
  rows: CloudGroup[], devices: Device[], client: GroupsClient): Promise<Change> {
  const group = selectGroup(rows, action.group);
  if (!group) throw new ConfigError("That group was not found. Run `kasa groups list` to see the groups.");
  const label = `"${clean(group.name)}" (${group.id})`;
  const view = displayGroup(group, devices);
  if (action.kind === "move") {
    const homes = (await client.homes()).filter((home) => action.home
      ? home.id === action.home || key(home.name) === key(action.home) : home.id === group.familyId);
    const home = homes[0];
    if (homes.length !== 1 || !home) throw new ConfigError("Choose one home by name or ID with --home.");
    const rooms = (home.rooms ?? []).filter((room) => room.id === action.room || key(room.name) === key(action.room));
    const room = rooms[0];
    if (rooms.length !== 1 || !room) throw new ConfigError("Could not select one room.");
    if (group.familyId === home.id && group.roomId === room.id) {
      return { summary: "The group is already in that room.", outcome: "", details: { group: view } };
    }
    return {
      summary: `Move group ${label} to "${clean(room.name)}".`,
      outcome: `Moved group ${label} to "${clean(room.name)}".`,
      apply: async () => {
        const current = (await client.list()).find((row) => row.id === group.id);
        if (!current || current.familyId !== group.familyId || current.roomId !== group.roomId) {
          throw new ConfigError("The group's location changed. List the groups again before retrying.");
        }
        await client.move(group.id, home.id, room.id);
        const updated = (await client.list()).find((row) => row.id === group.id);
        if (updated?.familyId !== home.id || updated.roomId !== room.id) {
          throw new ConfigError("TP-Link did not confirm the group's new room.");
        }
        return { group: displayGroup(updated, devices) };
      },
    };
  }
  if (action.kind === "rename") {
    const name = nameForWrite(action.name);
    if (group.name === name) return { summary: "The group already has that name.", outcome: "", details: { group: view } };
    if (rows.some((row) => row.id !== group.id && key(row.name) === key(name))) {
      throw new ConfigError("Another group already has that name.");
    }
    return {
      summary: `Rename group ${label} to "${clean(name)}".`, outcome: `Renamed group to "${clean(name)}".`,
      apply: async () => {
        const existing = await client.list();
        if (existing.find((row) => row.id === group.id)?.name !== group.name ||
            existing.some((row) => row.id !== group.id && key(row.name) === key(name))) {
          throw new ConfigError("The groups changed before rename. List them again before retrying.");
        }
        await client.rename(group.id, name);
        const matches = (await client.list()).filter((row) => key(row.name) === key(name));
        if (matches.length !== 1 || matches[0]?.id !== group.id) {
          throw new ConfigError("TP-Link did not confirm the new group name.");
        }
        return { group: displayGroup(matches[0], devices) };
      },
    };
  }
  if (action.kind === "delete") return {
    summary: `Delete group ${label} with ${view.devices.map(({ name, id }) => clean(name ?? id)).join(", ") || "no devices"}.`,
    outcome: `Deleted group ${label}.`, details: { group: view },
    apply: async () => {
      const current = (await client.list()).find((row) => row.id === group.id);
      if (!current) throw new ConfigError("The group was removed before this command could delete it.");
      if (current.name !== group.name || !unchangedMembership(group, current)) {
        throw new ConfigError("The group changed after it was listed. Run the command again to review the devices.");
      }
      await client.delete(group.id);
      if ((await client.list()).some(({ id }) => id === group.id)) {
        throw new ConfigError("TP-Link did not confirm that the group was deleted.");
      }
      return { id: group.id };
    },
  };

  if (action.kind !== "add" && action.kind !== "remove") throw new UsageError("Unknown group change.");
  const adding = action.kind === "add";
  const device = action.kind === "remove" && members(group).includes(action.device)
    ? { id: action.device, name: view.devices.find(({ id }) => id === action.device)?.name ?? action.device }
    : selectDevice(devices, action.device);
  const hasDevice = members(group).includes(device.id);
  if (hasDevice === adding) return {
    summary: `${clean(device.name)} is ${adding ? "already in" : "already absent from"} group ${label}.`,
    outcome: "", details: { group: view },
  };
  return {
    summary: `${adding ? "Add" : "Remove"} ${clean(device.name)} ${adding ? "to" : "from"} group ${label}.`,
    outcome: `${adding ? "Added" : "Removed"} ${clean(device.name)} ${adding ? "to" : "from"} group ${label}.`,
    details: { group: view },
    apply: async () => {
      if (adding && "model" in device) await client.add(group.id, groupThing(device));
      else await client.remove(group.id, device.id);
      const row = (await client.list()).find(({ id }) => id === group.id);
      if (!row || members(row).includes(device.id) !== adding) {
        throw new ConfigError("TP-Link did not confirm the group membership change.");
      }
      return { group: displayGroup(row, devices) };
    },
  };
}

function powerGroup(group: CloudGroup, on: boolean, devices: Device[],
  app: AppClient, client: GroupsClient): Change {
  const ids = [...new Set(members(group))];
  if (!ids.length) throw new ConfigError("This group has no devices.");
  const enrolled = ids.map((id) => devices.find((device) => device.id === id));
  if (enrolled.some((device) => !device || !device.type?.startsWith("SMART."))) {
    throw new ConfigError("Cloud group power needs every member to be a known modern Kasa device.");
  }
  const mode = on ? "on" : "off";
  const names = enrolled.map((device) => clean(device!.name)).join(", ");
  return {
    summary: `Turn ${mode} "${clean(group.name)}" and its devices (${names}).`,
    outcome: `Confirmed that every device in "${clean(group.name)}" is ${mode}.`,
    apply: async () => {
      const current = (await client.list()).find((row) => row.id === group.id);
      if (!current || !unchangedMembership(group, current)) {
        throw new ConfigError("The group membership changed. List the group before trying again.");
      }
      await Promise.all(ids.map((id) => readCloudPower(app, id)));
      const results = await Promise.allSettled(ids.map((id) => setCloudPower(app, id, on)));
      const failed = results.flatMap((result, index) => result.status === "rejected" ? [clean(enrolled[index]!.name)] : []);
      if (failed.length) throw new ConfigError(`Confirmed power for ${ids.length - failed.length} of ${ids.length} group devices. Check ${failed.join(", ")} before trying again.`);
      await client.setDesiredState(group.id, { ...current.stateDesired, on });
      const saved = (await client.list()).find((row) => row.id === group.id);
      if (!saved || saved.stateDesired?.on !== on || !unchangedMembership(group, saved)) {
        throw new ConfigError("Every requested device changed power, but TP-Link did not confirm the group state.");
      }
      return { group: displayGroup(saved, devices), power: mode };
    },
  };
}

export async function groupsCommand(action: GroupAction, opts: Options): Promise<void> {
  if (action.kind !== "list" && action.kind !== "presets") assertWritable(opts);
  const r = reporter(opts);
  const cfg = resolveConfig(opts);
  const account = readAccount(cfg);
  const vendor = cloud(cfg, r);
  const session = await vendor.login(account);
  const [app, devices] = await Promise.all([vendor.appService(session), vendor.deviceCatalog(session)]);
  const groups = new GroupsClient(app);
  const rows = await groups.list();
  if (action.kind === "list") {
    const output = rows.map((row) => displayGroup(row, devices));
    r.result(output, output.map((row) => `${clean(row.name)} (${row.id})  ${row.devices.map(
      ({ name, id, mac }) => `${clean(name ?? id)}${mac ? ` (${mac})` : ""}`).join(", ") || "No devices"}`).join("\n") || "No groups found.");
    return;
  }
  if (action.kind === "on" || action.kind === "off" || action.kind === "presets" || action.kind === "presets-set") {
    const group = selectGroup(rows, action.group);
    if (!group) throw new ConfigError("That group was not found.");
    if (action.kind === "on" || action.kind === "off") {
      await runChange(powerGroup(group, action.kind === "on", devices, app, groups), opts, r);
      return;
    }
    if (action.kind === "presets") {
      const result = groupPresets.safeParse(group.presets ?? { states: [], brightness: [] });
      if (!result.success) throw new ConfigError("TP-Link returned unsupported group presets.");
      r.result(result.data, JSON.stringify(result.data, null, 2));
      return;
    }
    const input = groupPresets.safeParse(await readJsonBody(opts));
    if (!input.success) throw new UsageError("Supply a list of brightness presets and a list of light states.");
    await runChange({
      summary: `Replace the presets for group "${clean(group.name)}".`, outcome: "TP-Link confirmed the group presets.",
      apply: async () => {
        await groups.setPresets(group.id, input.data);
        const saved = (await groups.list()).find(({ id }) => id === group.id);
        const checked = groupPresets.safeParse(saved?.presets);
        if (!checked.success || JSON.stringify(checked.data) !== JSON.stringify(input.data)) {
          throw new ConfigError("TP-Link did not confirm the group presets.");
        }
        return { group: displayGroup(group, devices), presets: checked.data };
      },
    }, opts, r);
    return;
  }
  const change = action.kind === "create"
    ? await createGroup(action, rows, devices, groups, () => vendor.thingRegistry(session, app))
    : await planGroupChange(action, rows, devices, groups);
  await runChange(change, opts, r);
}

export async function renameCommand(device: string, name: string, opts: Options): Promise<void> {
  assertWritable(opts);
  const label = nameForWrite(name);
  const r = reporter(opts);
  const cfg = resolveConfig(opts);
  const account = readAccount(cfg);
  const vendor = cloud(cfg, r);
  const session = await vendor.login(account);
  const selected = selectDevice(await vendor.deviceCatalog(session), device);
  const details = { mac: macAddress(selected.mac), name: label };
  await runChange({
    summary: selected.name === label ? `${clean(label)} already has that cloud name.`
      : `Rename "${clean(selected.name)}" (${details.mac}) to "${clean(label)}" in TP-Link cloud.`,
    outcome: `Renamed the device to "${clean(label)}".`, details,
    apply: selected.name === label ? undefined : async () => {
      await vendor.setAlias(session, selected.id, label, selected.type);
      const current = (await vendor.deviceCatalog(session)).find(({ id }) => id === selected.id);
      if (current?.name !== label) throw new ConfigError("TP-Link did not confirm the new cloud name.");
      return details;
    },
  }, opts, r);
}
