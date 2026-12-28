import { resolveConfig } from "../../config.js";
import { reporter } from "../output.js";
import { cloud, readAccount } from "./cloud.js";

export async function whoamiCommand(
  opts: { json?: boolean; account?: string; baseUrl?: string } = {},
): Promise<void> {
  const r = reporter(opts);
  const config = resolveConfig(opts);
  const account = readAccount(config);
  await cloud(config, r).verifyAccount(account);
  r.result({ account: config.account, email: account.email }, `Signed in as ${account.email}.`);
}
