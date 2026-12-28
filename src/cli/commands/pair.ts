import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { ConfigError, UsageError } from "../../errors.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { openFeature } from "./features.js";

type Options = GuardOptions & { account?: string; controller: string; openWindow?: boolean };
const homeKit = z.object({ mfi_setup_code: z.string().regex(/^(?:\d{8}|\d{3}-\d{2}-\d{3})$/) });
const matter = z.object({
  setup_code: z.string().regex(/^(?:\d{11}|\d{21})$/).nullish(),
  setup_payload: z.string().regex(/^MT:[0-9A-Z.-]{1,256}$/).nullish(),
}).transform(({ setup_code, setup_payload }) => ({
  code: setup_code ?? undefined, payload: setup_payload ?? undefined,
})).refine(({ code, payload }) => Boolean(code || payload));
const windowReply = z.object({ expired_time: z.number().int().positive() });
type Handoff =
  | { version: 1; protocol: "homekit"; code: string }
  | { version: 1; protocol: "matter"; code?: string; payload?: string };

type Controller = { check(path: string): Promise<void>; run(path: string, handoff: Handoff): Promise<void> };

async function checkController(path: string): Promise<void> {
  try {
    if ((await stat(path)).isFile()) {
      await access(path, constants.X_OK);
      return;
    }
  } catch {
    // Use the same error for a missing file or one that cannot run.
  }
  throw new ConfigError("The pairing controller must be a file you can run.");
}

async function runController(path: string, handoff: Handoff): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(path, [], {
      stdio: ["pipe", "ignore", "ignore"],
      windowsHide: true,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(PATH|HOME|USERPROFILE|SystemRoot|APPDATA|LOCALAPPDATA|XDG_CONFIG_HOME|TMPDIR|TEMP|TMP)$/i.test(key))),
    });
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new ConfigError("The pairing controller timed out. Check whether the device joined the controller."));
    }, 180_000);
    const fail = () => {
      clearTimeout(timeout);
      reject(new ConfigError("The pairing controller could not complete the request. Check its pairing status."));
    };
    child.once("error", fail);
    child.stdin.once("error", () => {
      child.kill("SIGKILL");
      fail();
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else fail();
    });
    child.stdin.end(JSON.stringify(handoff) + "\n");
  });
}

export async function pairCommand(
  target: string, ecosystem: string, opts: Options,
  connect = openFeature, controller: Controller = { check: checkController, run: runController },
): Promise<void> {
  if (ecosystem !== "homekit" && ecosystem !== "matter") throw new UsageError("Use homekit or matter for pairing.");
  if (!isAbsolute(opts.controller)) throw new UsageError("Enter the full path to the controller executable.");
  if (opts.openWindow && ecosystem !== "matter") throw new UsageError("Only Matter uses --open-window.");
  assertWritable(opts);
  const r = reporter(opts);
  const summary = `Pair ${target.replace(/[\p{C}]/gu, " ")} through the selected ${ecosystem} controller.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(true, summary), true, r);
    return;
  }
  const answer = await confirmDestructive(summary, opts);
  if (!answer.confirmed) {
    const result = abortOutcome(answer.reason, "Pairing cancelled.");
    r.result(result, result.hint ?? result.summary);
    if (!result.ok) process.exitCode = 1;
    return;
  }

  await controller.check(opts.controller);
  const rpc = await connect(target, opts, r, "pair");
  if (ecosystem === "homekit") {
    const info = homeKit.safeParse(await rpc("get_homekit_info"));
    if (!info.success) throw new ConfigError("The device did not supply a HomeKit setup code.");
    await controller.run(opts.controller, { version: 1, protocol: ecosystem, code: info.data.mfi_setup_code });
  } else {
    if (opts.openWindow) {
      const opened = windowReply.safeParse(await rpc("start_commission"));
      if (!opened.success) throw new ConfigError("The device did not confirm an open Matter pairing window.");
    }
    const info = matter.safeParse(await rpc("get_matter_setup_info"));
    if (!info.success) throw new ConfigError("The device did not supply a Matter setup code or payload.");
    await controller.run(opts.controller, { version: 1, protocol: ecosystem, ...info.data });
  }
  printDryRun(dryRunSummary(true, "The controller reported successful pairing."), false, r);
}
