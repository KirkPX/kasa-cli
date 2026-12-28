import { clearCloudSession, getCredentialStore, saveCloudKeyPair, storeLabel, withCloudSessionLock } from "../../auth.js";
import { accountSchema } from "../../client-cloud.js";
import { resolveConfig } from "../../config.js";
import { LoginError } from "../../errors.js";
import { runBrowserLogin } from "../../login/server.js";
import { promptLine, promptSecret, readEmailCode } from "../../login/prompt.js";
import { reporter } from "../output.js";
import { cloud, readAccount, readCloudKeys } from "./cloud.js";

export type LoginOpts = {
  json?: boolean;
  paste?: boolean;
  force?: boolean;
  account?: string;
  email?: string;
  emailCode?: boolean;
};

export async function loginCommand(opts: LoginOpts = {}): Promise<void> {
  const r = reporter(opts);
  const cfg = resolveConfig(opts);
  if (!opts.force && !opts.emailCode && !opts.email && !process.env.KASA_PASSWORD &&
      !process.env.KASA_CLOUD_ACCESS_KEY && !process.env.KASA_CLOUD_SIGNING_KEY && cfg.apiKey) {
    let saved;
    try {
      readCloudKeys(cfg);
      saved = readAccount(cfg);
    } catch {
      // Start a fresh sign-in if the saved credentials are incomplete.
    }
    if (saved) {
      await cloud(cfg, r).verifyAccount(saved);
      r.result({ loggedIn: true, account: cfg.account, changed: false },
        `Already signed in as ${saved.email}. Use kasa login --force to sign in again.`);
      return;
    }
  }

  const email = opts.email || process.env.KASA_EMAIL ||
    (process.stdin.isTTY ? await promptLine("TP-Link account email: ") : "");
  const emailOK = accountSchema.shape.email.safeParse(email);
  if (!emailOK.success) throw new LoginError("Enter the TP-Link account email or set KASA_EMAIL.");
  const verify = async (password: string) => {
    if (!password) throw new LoginError("Enter the TP-Link account password.");
    const account = { email, password };
    const keys = readCloudKeys(cfg);
    await cloud(cfg, r, keys).login(account, opts.emailCode
      ? { emailCode: readEmailCode } : undefined, true);
    if (process.env.KASA_CLOUD_ACCESS_KEY || process.env.KASA_CLOUD_SIGNING_KEY) {
      saveCloudKeyPair(cfg.account, JSON.stringify(keys));
    }
    const store = getCredentialStore();
    const stored = store.setApiKey(cfg.account, JSON.stringify(account)) ?? store.kind;
    return { credentialStore: stored, persistent: store.persistent };
  };

  const saved = process.env.KASA_PASSWORD
    ? await verify(process.env.KASA_PASSWORD)
    : opts.paste || opts.emailCode || process.env.KASA_CLI_NO_BROWSER || !process.stdout.isTTY
      ? await verify(await promptSecret("TP-Link account password: "))
      : await runBrowserLogin({ accept: verify });
  if (!saved.persistent) r.warn("The password will not persist after this process exits.");
  r.result({ loggedIn: true, account: cfg.account, ...saved },
    `Signed in as ${email}. Credentials saved to the ${storeLabel(saved.credentialStore)}.`);
}

export async function logoutCommand(opts: LoginOpts = {}): Promise<void> {
  const r = reporter(opts);
  const { account } = resolveConfig(opts);
  await withCloudSessionLock(account, async () => {
    clearCloudSession(account);
    getCredentialStore().deleteApiKey(account);
  });
  r.result({ cleared: true, account }, `Signed out (${account}).`);
}

export function isConfigured(): boolean {
  try {
    readAccount(resolveConfig());
    return true;
  } catch {
    return false;
  }
}
