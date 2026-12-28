import { z } from "zod";
import { cloudSessionStore, getCloudKeyPair } from "../../auth.js";
import { accountSchema, CloudClient, type ClientKeys, type KasaAccount } from "../../client-cloud.js";
import { resolveConfig, type ResolvedConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { readEmailCode } from "../../login/prompt.js";
import { reporter, type Reporter } from "../output.js";

export function readAccount(config: ResolvedConfig): KasaAccount {
  let input: unknown;
  if (config.apiKey) {
    try { input = JSON.parse(config.apiKey); } catch { /* Validate below without echoing input. */ }
  } else {
    throw new ConfigError("Not signed in.", "Run `kasa login`, or set KASA_EMAIL and KASA_PASSWORD.");
  }
  const account = accountSchema.safeParse(input);
  if (!account.success) throw new ConfigError("The Kasa account email or password is missing or invalid.",
    "Run `kasa login --force` or check the KASA_EMAIL and KASA_PASSWORD values.");
  return account.data;
}

export function readCloudKeys(config: ResolvedConfig): ClientKeys {
  let stored: unknown;
  try { stored = JSON.parse(getCloudKeyPair(config.account) ?? "null"); } catch { /* Validate below. */ }
  const pair = z.object({ access: z.string().min(1), signing: z.string().min(1) }).safeParse(stored);
  const access = process.env.KASA_CLOUD_ACCESS_KEY || (pair.success ? pair.data.access : undefined);
  const signing = process.env.KASA_CLOUD_SIGNING_KEY || (pair.success ? pair.data.signing : undefined);
  const missing = [!access && "KASA_CLOUD_ACCESS_KEY", !signing && "KASA_CLOUD_SIGNING_KEY"].filter(Boolean);
  if (!access || !signing) throw new ConfigError(`TP-Link cloud client credentials are missing (${missing.join(", ")}).`,
    "Supply the signing keys in the environment when you run `kasa login --paste --force` to save them.");
  return { access, signing };
}

export function cloud(config: ResolvedConfig, r: Reporter, keys = readCloudKeys(config)): CloudClient {
  return new CloudClient({
    baseUrl: config.baseUrl, timeoutMs: config.timeoutMs,
    sessions: cloudSessionStore(config.account),
    onSession: config.verbose ? (state) =>
      r.warn(state === "reused" ? "Using saved TP-Link session." : state === "renewed"
        ? "Renewed the saved TP-Link session." : "Signing in to TP-Link.") : undefined,
    onRetry: ({ operation, attempt, delayMs }) =>
      r.note(`${operation} was rate limited. Retry ${attempt} in ${delayMs} ms.`),
  }, keys);
}

export async function cloudCommand(opts: {
  json?: boolean; account?: string; baseUrl?: string; emailCode?: boolean; legacy?: boolean; index?: number; limit?: number;
}): Promise<void> {
  if (opts.legacy && (opts.index !== undefined || opts.limit !== undefined)) {
    throw new UsageError("Choose either the legacy list or the paged list.");
  }
  if (opts.limit !== undefined && (opts.limit < 1 || opts.limit > 100)) throw new UsageError("Use a list limit from 1 to 100.");
  const view = opts.legacy ? { legacy: true as const } : opts.index !== undefined || opts.limit !== undefined
    ? { index: opts.index ?? 0, limit: opts.limit ?? 20 } : undefined;
  const r = reporter(opts);
  const cfg = resolveConfig(opts);
  const account = readAccount(cfg);
  const devices = await cloud(cfg, r).devices(account, opts.emailCode
    ? { emailCode: readEmailCode } : undefined, view);
  const pretty = devices.map((d) => `${d.status.padEnd(7)}  ${d.name.replace(/[\p{C}]/gu, " ")}  (${d.model}, ${d.mac})`).join("\n");
  r.result(devices, pretty || "No devices found.");
}
