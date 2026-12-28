import { InterruptedError } from "./errors.js";

/** Leave power on even if an off request lost its reply or the command was interrupted. */
export async function cyclePower(
  setPower: (on: boolean) => Promise<void>,
  cycles: number,
  interval: number,
  wait: (ms: number) => Promise<unknown>,
  recover: () => Promise<void> = () => setPower(true),
): Promise<void> {
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    for (let cycle = 0; cycle < cycles; cycle++) {
      if (interrupted) throw new InterruptedError();
      try {
        await setPower(false);
        await wait(interval);
      } finally {
        try { await setPower(true); }
        catch { await recover(); }
      }
      if (interrupted) throw new InterruptedError();
      if (cycle + 1 < cycles) await wait(interval);
    }
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
