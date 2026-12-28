import { z } from "zod";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { assertWritable, abortOutcome, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { cloud, readAccount } from "./cloud.js";
import { deviceNamesMatch } from "./features.js";

const identifiers = z.string().regex(/^[a-z0-9_-]{1,128}$/i);
const record = z.object({
  shareId: identifiers, thingName: z.string(), shareStatus: z.string().optional(), deviceName: z.string().optional(),
  shareExpiredTime: z.string().optional(), isSubThing: z.boolean().nullish(),
});
const result = z.object({ page: z.number().int(), total: z.number().int().nonnegative(), data: z.array(record) });
type Opts = GuardOptions & { account?: string; baseUrl?: string };

export async function sharingCommand(action: string, first: string | undefined, second: string | undefined, opts: Opts) {
  if (!["list", "invite", "accept", "reject", "revoke", "leave"].includes(action)) {
    throw new UsageError("Use list, invite, accept, reject, revoke or leave.");
  }
  const r = reporter(opts);
  const forDevice = action === "invite" || action === "revoke";
  if (action !== "list") {
    assertWritable(opts);
    if (forDevice && (!first || !z.email().safeParse(second).success)) {
      throw new UsageError("Pass the device and the recipient's account email.");
    }
    if (!forDevice && (!identifiers.safeParse(first).success || second !== undefined)) {
      throw new UsageError("Pass one sharing ID.");
    }
    const summary = forDevice ? `${action} sharing for ${first!.replace(/[\p{C}]/gu, " ")} and ${second}.`
      : action === "leave" ? `Remove received share ${first} from this account.` : `${action} invitation ${first}.`;
    if (opts.dryRun) {
      printDryRun(dryRunSummary(true, summary), true, r);
      return;
    }
    const answer = await confirmDestructive(summary, opts);
    if (!answer.confirmed) {
      const outcome = abortOutcome(answer.reason, "Sharing change cancelled.");
      r.result(outcome, outcome.hint ?? outcome.summary);
      if (!outcome.ok) process.exitCode = 1;
      return;
    }
  } else if (first !== undefined || second !== undefined || opts.dryRun || opts.yes) {
    throw new UsageError("Sharing list takes no target and only reads the cloud.");
  }
  const cfg = resolveConfig(opts);
  const vendor = cloud(cfg, r);
  const account = readAccount(cfg);
  const session = await vendor.login(account);
  const app = await vendor.appService(session);
  async function list(role: "owner" | "sharer") {
    const rows = new Map<string, z.infer<typeof record>>();
    let total: number | undefined;
    for (let page = 0; page < 100; page++) {
      const { data } = await app.request("/v1/things/share", { params: { page, pageSize: 20, shareRole: role } });
      const next = result.safeParse(data);
      if (!next.success || next.data.page !== page || (total !== undefined && total !== next.data.total)) break;
      total = next.data.total;
      for (const row of next.data.data) {
        if (rows.has(row.shareId)) throw new ConfigError("The sharing list changed while it was being read.");
        rows.set(row.shareId, row);
      }
      if (rows.size === total) return [...rows.values()];
      if (!next.data.data.length || rows.size > total) break;
    }
    throw new ConfigError("TP-Link did not return a complete sharing list.");
  }

  if (action === "list") {
    const [sent, received] = await Promise.all([list("owner"), list("sharer")]);
    const lines = (label: string, rows: typeof sent) => [label, ...rows.map((row) =>
      `  ${row.deviceName ?? row.thingName} (${row.shareId})  ${row.shareStatus ?? "status unavailable"}`.replace(/[\p{C}]/gu, " ")),
    ...(rows.length ? [] : ["  None."])];
    r.result({ sent, received }, [...lines("Sent shares", sent), ...lines("Received shares", received)].join("\n"));
    return;
  }

  if (action === "leave") {
    const share = (await list("sharer")).find(({ shareId }) => shareId === first);
    if (!share || !identifiers.safeParse(share.thingName).success) throw new ConfigError("The received share was not found.");
    const registered = share.isSubThing == null ? (await vendor.thingRegistry(session, app)).get(share.thingName) : undefined;
    const isSubThing = share.isSubThing ?? registered?.isSubThing;
    if (isSubThing == null) throw new ConfigError("TP-Link did not identify whether this shared device uses a hub.");
    const reply = await app.request("/v1/things/user-role", { method: "DELETE", body: {
      userAccount: account.email, things: [{ thingName: share.thingName, isSubThing }],
    } });
    const check = z.object({ error_code: z.literal(0).optional(), errorCode: z.literal(0).optional() }).nullable().safeParse(reply.data);
    if (!check.success) throw new ConfigError("TP-Link did not confirm that you left the share.");
  } else if (!forDevice) {
    if (!(await list("sharer")).some(({ shareId }) => shareId === first)) throw new ConfigError("That invitation was not found.");
    const reply = await app.request("/v1/things/share", { method: "POST", body: {
      shareList: [{ shareId: first, action: action === "accept" ? "ACCEPT" : "REJECT" }],
    } });
    const check = z.object({ handleList: z.array(z.object({ shareId: identifiers, code: z.number().nullish() })),
      failList: z.array(z.unknown()).nullish() }).safeParse(reply.data);
    if (!check.success || check.data.failList?.length || !check.data.handleList.some(({ shareId, code }) =>
      shareId === first && (code === undefined || code === null || code === 0))) {
      throw new ConfigError("TP-Link did not confirm the invitation change.");
    }
  } else {
    const matches = (await vendor.deviceCatalog(session)).filter((device) => deviceNamesMatch(first!, device));
    const device = matches[0];
    if (matches.length !== 1 || !device?.id || !identifiers.safeParse(device.id).success) {
      throw new ConfigError("Could not identify the device. Use its full MAC address.");
    }
    if (action === "invite") {
      const reply = await app.request("/v1/things/share", { method: "PUT", body: { shareList: [{
        thingName: device.id, deviceType: device.type, isSubThing: false, sharerUserName: second,
        appCategory: "TP-Link_Tapo", shareExpires: 432000,
      }] } });
      const accepted = z.object({ failList: z.array(z.unknown()).nullish(),
        launchList: z.array(z.unknown()).min(1) }).safeParse(reply.data);
      if (!accepted.success || accepted.data.failList?.length) throw new ConfigError("TP-Link did not confirm the invitation.");
    } else {
      await app.request(`/v1/things/${device.id}/users`, { method: "DELETE",
        body: { ownerAccount: account.email, isSubThing: false, userAccountList: [{ userAccount: second }] } });
    }
  }
  printDryRun(dryRunSummary(true, "TP-Link accepted the sharing request."), false, r);
}
