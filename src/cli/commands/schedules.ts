import { UsageError } from "../../errors.js";
import type { GuardOptions } from "../guardrails.js";
import type { BodyOptions } from "../read-file.js";
import { appRead } from "./app-read.js";
import { appWrite } from "./app-write.js";

const reads = { list: "thing-schedules", "smart-list": "thing-smart-schedules" } as const;
const writes = { add: "thing-schedule-add", edit: "thing-schedule-edit", "smart-edit": "thing-smart-schedule-edit" } as const;
type Options = BodyOptions & GuardOptions & { account?: string; baseUrl?: string };

export async function schedulesCommand(operation: string, device: string, rule: string | undefined, opts: Options) {
  if (Object.hasOwn(reads, operation)) {
    if (rule || opts.yes || opts.dryRun) throw new UsageError("A schedule list only takes a device and optional query data.");
    return appRead(reads[operation as keyof typeof reads], device, opts);
  }
  if (operation === "delete") {
    if (!rule || opts.data !== undefined || opts.dataFile !== undefined) {
      throw new UsageError("Enter the ID of the schedule to delete.");
    }
    return appWrite("thing-rules-delete", device, { ...opts,
      data: JSON.stringify({ removeAll: false, ruleIds: [rule], ruleType: "SCHEDULE" }) });
  }
  if (!Object.hasOwn(writes, operation)) throw new UsageError("Use list, add, edit, delete, smart-list or smart-edit.");
  return appWrite(writes[operation as keyof typeof writes], device, { ...opts, rule });
}
