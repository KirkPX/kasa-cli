import { UsageError } from "../../errors.js";
import type { GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { featureCommand, openCloudDevice } from "./features.js";

const operations = { status: "firmware", progress: "firmware-progress", update: "firmware-update" } as const;
type Options = GuardOptions & { account?: string; baseUrl?: string; legacy?: boolean; versions?: boolean };

export async function firmwareCommand(operation: string, device: string, opts: Options) {
  if (operation === "releases") {
    if (opts.yes || opts.dryRun) throw new UsageError("Firmware releases only reads the cloud.");
    const r = reporter(opts);
    const target = await openCloudDevice(device, opts, r);
    const releases = await target.client.firmwareReleases(target.session, target.device, opts);
    r.result(releases, releases.map((row) => [row.fwVer, row.fwTitle, row.fwReleaseDate]
      .filter(Boolean).join("  ").replace(/[\p{C}]/gu, " ")).join("\n") || "No firmware releases returned.");
    return;
  }
  if (!Object.hasOwn(operations, operation)) throw new UsageError("Use status, progress, update or releases.");
  if (opts.legacy || opts.versions) throw new UsageError("Only firmware releases takes --legacy or --versions.");
  await featureCommand(device, operations[operation as keyof typeof operations], { ...opts, viaCloud: true });
}
