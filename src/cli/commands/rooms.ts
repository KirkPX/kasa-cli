import { randomBytes } from "node:crypto";
import { GroupsClient } from "../../client-groups.js";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { cloud, readAccount } from "./cloud.js";
import { deviceNamesMatch } from "./features.js";

type Options = GuardOptions & { account?: string; home?: string; baseUrl?: string };
type Action =
  | { kind: "list" }
  | { kind: "create" | "delete"; room: string }
  | { kind: "rename"; room: string; name: string }
  | { kind: "move"; room: string; device: string };
const clean = (name: string) => name.replace(/[\p{C}]/gu, " ");
const named = (value: string, item: { id: string; name: string }) =>
  item.id === value || item.name.toLowerCase() === value.toLowerCase();

export async function roomsCommand(action: Action, opts: Options): Promise<void> {
  if (action.kind !== "list") assertWritable(opts);
  const r = reporter(opts);
  const cfg = resolveConfig(opts);
  const vendor = cloud(cfg, r);
  const session = await vendor.login(readAccount(cfg));
  const app = await vendor.appService(session);
  const facilities = new GroupsClient(app);
  const [homes, catalog, registry] = await Promise.all([
    facilities.homes(), vendor.deviceCatalog(session), vendor.thingRegistry(session, app),
  ]);
  const matching = opts.home ? homes.filter((home) => named(opts.home!, home)) : homes;
  if (action.kind === "list") {
    const rooms = matching.flatMap((home) => (home.rooms ?? []).map((room) => ({
      ...room, home: home.name || null, homeId: home.id,
      devices: catalog.filter(({ id }) => {
        const thing = id ? registry.get(id) : undefined;
        return thing?.familyId === home.id && thing.roomId === room.id;
      }).map(({ name, mac }) => ({ name, mac })),
    })));
    r.result(rooms, rooms.map(({ id, name, devices }) =>
      `${clean(name)} (${id})  ${devices.map((device) => clean(device.name)).join(", ")}`).join("\n") || "No rooms found.");
    return;
  }
  const choices = opts.home || matching.length === 1 ? matching : matching.filter((home) => home.default);
  const home = choices[0];
  if (choices.length !== 1 || !home) throw new ConfigError("Choose one home by ID with --home.");
  const rooms = home.rooms ?? [];
  const selected = rooms.filter((room) => named(action.room, room));
  const room = selected[0];
  if (selected.length > 1) throw new ConfigError("More than one room has that name. Use its ID from rooms list.");
  if (action.kind !== "create" && !room) throw new ConfigError("That room was not found in the selected home.");
  const newName = action.kind === "rename" ? action.name.trim() : action.kind === "create" ? action.room.trim() : undefined;
  if (newName !== undefined && (!newName || /[\p{C}]/u.test(newName))) throw new UsageError("Enter a valid room name.");
  if (newName && rooms.some((other) => named(newName, other) && (action.kind !== "rename" || other.id !== room?.id))) {
    throw new ConfigError("A room already has that name. Use its ID or choose a new name.");
  }
  if (action.kind === "delete" && [...registry.values()].some((thing) =>
    thing.familyId === home.id && thing.roomId === room?.id)) {
    throw new ConfigError("Move the devices out before deleting the room.");
  }
  const groupPath = `/v1/families/${home.id}/rooms`;
  const device = action.kind === "move" ? catalog.filter((entry) => deviceNamesMatch(action.device, entry)) : [];
  const selectedDevice = device[0];
  if (action.kind === "move" && (device.length !== 1 || !selectedDevice?.id)) {
    throw new ConfigError("Could not select one Kasa device. Use its full MAC address.");
  }
  const summary = action.kind === "move" && selectedDevice
    ? `Move ${clean(selectedDevice.name)} to room "${clean(room!.name)}".`
    : `${action.kind[0]!.toUpperCase() + action.kind.slice(1)} room "${clean(room?.name ?? action.room)}"${action.kind === "rename" ? ` to "${clean(newName!)}"` : ""}.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  const answer = await confirmDestructive(summary, opts);
  if (!answer.confirmed) {
    const aborted = abortOutcome(answer.reason, "Room change cancelled.");
    r.result(aborted, aborted.hint ?? aborted.summary);
    if (!aborted.ok) process.exitCode = 1;
    return;
  }
  if (action.kind === "move" && selectedDevice?.id && room) {
    if (registry.get(selectedDevice.id)?.roomId === room.id && registry.get(selectedDevice.id)?.familyId === home.id) {
      printDryRun(dryRunSummary(false, "The device is already in that room."), false, r);
      return;
    }
    await app.request("/v1/families/thing-settings", {
      method: "POST", body: { familyId: home.id, roomId: room.id, thingNames: [selectedDevice.id] },
    });
    const check = (await vendor.thingRegistry(session, app)).get(selectedDevice.id);
    if (check?.familyId !== home.id || check.roomId !== room.id) {
      throw new ConfigError("TP-Link did not confirm the move.");
    }
    printDryRun(dryRunSummary(true, "The device moved to the selected room."), false, r);
    return;
  }
  const id = room?.id ?? randomBytes(4).toString("hex");
  if (action.kind === "delete") {
    const latest = await vendor.thingRegistry(session, app);
    if ([...latest.values()].some((thing) => thing.familyId === home.id && thing.roomId === id)) {
      throw new ConfigError("A device has moved into the room. List the rooms again before deleting it.");
    }
    await app.request(`${groupPath}/${id}`, { method: "DELETE" });
  } else {
    await app.request(groupPath, { method: "PUT", body: { id, name: newName } });
  }
  const found = (await facilities.homes()).find((candidate) => candidate.id === home.id)?.rooms?.find((entry) => entry.id === id);
  if (action.kind === "delete" ? Boolean(found) : found?.name !== newName) {
    throw new ConfigError("TP-Link did not confirm the room change.");
  }
  printDryRun(dryRunSummary(true, "TP-Link confirmed the room change."), false, r, { id });
}
