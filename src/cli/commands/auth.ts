// `kasa auth` manages the stored API key from a script. People should use
// `login`, which checks the key first. The token is never printed back in full.

import pc from "picocolors";
import { clearCloudSession, getCredentialStore, getCredentialStoreInfo, storeLabel, withCloudSessionLock } from "../../auth.js";
import { accountSchema } from "../../client-cloud.js";
import { resolveConfig } from "../../config.js";
import { UsageError } from "../../errors.js";
import { reporter } from "../output.js";

export type AuthOpts = {
  status?: boolean;
  login?: boolean;
  logout?: boolean;
  apiKey?: string;
  account?: string;
  json?: boolean;
};

/**
 * Dispatch `kasa auth`. `--status` is checked first, so
 * `auth --status --api-key x` reports and writes nothing. Explicit intent wins.
 */
export async function authCommand(opts: AuthOpts): Promise<void> {
  if (opts.status) return authStatus(opts);
  if (opts.logout) return authLogout(opts);
  if (opts.login || opts.apiKey) {
    return authLogin(opts.apiKey === "-" ? { ...opts, apiKey: await readKeyFromStdin() } : opts);
  }
  return authStatus(opts);
}

async function authLogin(opts: AuthOpts): Promise<void> {
  const raw = opts.apiKey || process.env.KASA_API_KEY;
  if (!raw) {
    throw new UsageError(
      "No account credentials given.",
      "Run `kasa login`, or pipe JSON with email and password into `kasa auth --login --api-key -`."
    );
  }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { /* validated below without echoing input */ }
  const valid = accountSchema.safeParse(parsed);
  if (!valid.success) {
    throw new UsageError(
      "Invalid account credentials: expected JSON with email and password.",
      "Run `kasa login` (or `kasa login --paste`), or set KASA_EMAIL and KASA_PASSWORD."
    );
  }
  const apiKey = JSON.stringify(valid.data);
  const { account } = resolveConfig({ account: opts.account });
  const store = getCredentialStore();
  const savedTo = await withCloudSessionLock(account, async () => {
    const saved = store.setApiKey(account, apiKey) ?? store.kind;
    clearCloudSession(account);
    return saved;
  });
  const r = reporter(opts);

  if (!store.persistent) {
    r.warn(
      pc.yellow(
        "Warning: these credentials will NOT persist after the process exits. " +
          "Use KASA_EMAIL and KASA_PASSWORD for automation."
      )
    );
  }
  r.result(
    { saved: true, account, credentialStore: savedTo, persistent: store.persistent },
    `Saved credential for account "${account}" in your ${storeLabel(savedTo)}.`
  );
}

/** `--api-key -` keeps the key out of shell history and the process list. */
async function readKeyFromStdin(stdin: NodeJS.ReadStream = process.stdin): Promise<string> {
  if (stdin.isTTY) {
    throw new UsageError(
      "--api-key - reads the key from standard input, but nothing is piped in.",
      "Pipe the key in, or run `kasa login`, which asks for it without showing it."
    );
  }
  let text = "";
  stdin.setEncoding("utf-8");
  for await (const chunk of stdin) text += chunk;
  const key = text.trim();
  if (!key) throw new UsageError("--api-key - read nothing from standard input.");
  return key;
}

async function authLogout(opts: AuthOpts): Promise<void> {
  const { account } = resolveConfig({ account: opts.account });
  await withCloudSessionLock(account, async () => {
    clearCloudSession(account);
    getCredentialStore().deleteApiKey(account);
  });
  reporter(opts).result(
    { cleared: true, account },
    `Cleared API key for account "${account}".`
  );
}

function authStatus(opts: AuthOpts): void {
  const cfg = resolveConfig({ account: opts.account });
  const store = getCredentialStoreInfo();
  const status = {
    account: cfg.account,
    baseUrl: cfg.baseUrl,
    authenticated: Boolean(cfg.apiKey),
    credentialStore: store.kind,
    persistent: store.persistent,
  };

  reporter(opts).result(
    status,
    [
      `Account:       ${status.account}`,
      `Base URL:      ${status.baseUrl}`,
      `Authenticated: ${status.authenticated ? "yes" : "no"}`,
      `Store:         ${status.credentialStore} (persistent: ${status.persistent})`,
    ].join("\n")
  );
}
