import { createHash, createHmac, randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { getCredentialStore } from "../../auth.js";
import type { AppSigning } from "../../client-cloud.js";
import { loadCatalog, prepareCloudRequest, readCloudResult, type CloudCatalog, type CloudContract } from "../../cloud-contract.js";
import { resolveConfig } from "../../config.js";
import { ConfigError, UsageError } from "../../errors.js";
import { abortOutcome, assertWritable, confirmDestructive, dryRunSummary, printDryRun, type GuardOptions } from "../guardrails.js";
import { reporter } from "../output.js";
import { readJsonBody, type BodyOptions } from "../read-file.js";
import { cloud, readAccount } from "./cloud.js";

type Options = BodyOptions & GuardOptions & { account?: string; baseUrl?: string; saveAs?: string; file?: string };
const stashName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const stashKey = (account: string, name: string) => `app-reply:${account}:${name}`;
const signingKey = (account: string, service: AppSigning) => `app-signing:${account}:${service}`;
const signingKeys = z.strictObject({
  access: z.string().regex(/^[A-Za-z0-9_+=/.-]{1,256}$/),
  signing: z.string().min(1).max(8192),
});

function readSigning(account: string, service: AppSigning) {
  const prefix = `KASA_${service.toUpperCase()}`;
  const access = process.env[`${prefix}_ACCESS_KEY`];
  const signing = process.env[`${prefix}_SIGNING_KEY`];
  let value: unknown = { access, signing };
  if (!access && !signing) {
    const stored = getCredentialStore().getApiKey(signingKey(account, service));
    try { value = stored && JSON.parse(stored); } catch { value = null; }
  }
  const keys = signingKeys.safeParse(value);
  if (!keys.success) {
    throw new ConfigError(`Set both ${prefix}_ACCESS_KEY and ${prefix}_SIGNING_KEY or save the service keys with app-call set-signing.`);
  }
  return keys.data;
}

async function encodeFile(file: string, form: NonNullable<CloudContract["formFile"]>) {
  const maxBytes = 24 * 1024 * 1024;
  const handle = await open(file, "r").catch(() => { throw new UsageError("Cannot read the upload file."); });
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size < 1 || stats.size > maxBytes) {
      throw new UsageError("Use a nonempty file of at most 24 MB.");
    }
    const contents = Buffer.alloc(stats.size + 1);
    const { bytesRead } = await handle.read(contents, 0, contents.length, 0);
    if (bytesRead !== stats.size) throw new UsageError("The upload file changed during the read.");
    const boundary = randomUUID();
    const part = `Content-Disposition: form-data; name="${form.part}"; filename="${form.filename}"\r\n`;
    const contentType = form.contentType ? `Content-Type: ${form.contentType}\r\n` : "";
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\n${part}${contentType}\r\n`),
      contents.subarray(0, bytesRead), Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return { body: Uint8Array.from(body).buffer, mime: `multipart/form-data; boundary=${boundary}` };
  } finally {
    await handle.close();
  }
}

function contractFor(catalog: CloudCatalog, operation?: string): CloudContract {
  if (!operation || !Object.hasOwn(catalog.routes, operation)) {
    throw new UsageError("Choose an app operation from `kasa app-call list`.");
  }
  return catalog.routes[operation]!;
}

function describe(catalog: CloudCatalog, route: CloudContract) {
  const models: Record<string, unknown> = Object.create(null);
  function add(shape: unknown) {
    if (!Array.isArray(shape)) return;
    if (shape[0] === "ref" && typeof shape[1] === "string" && !Object.hasOwn(models, shape[1])) {
      const model = catalog.models[shape[1]];
      models[shape[1]] = model;
      if (model && !Array.isArray(model)) for (const field of Object.values(model)) add(field);
    }
    if (shape[0] === "list" || shape[0] === "map" || shape[0] === "strings") add(shape[1]);
  }
  for (const shape of [route.body, route.result, ...Object.values(route.query)]) add(shape);
  return { ...route, models };
}

function useSavedValues(value: unknown, account: string): unknown {
  if (Array.isArray(value)) return value.map((entry) => useSavedValues(entry, account));
  if (value === null || typeof value !== "object") return value;
  const entry = value as Record<string, unknown>;
  if (!Object.hasOwn(entry, "$reply")) {
    return Object.fromEntries(Object.entries(entry).map(([key, field]) => [key, useSavedValues(field, account)]));
  }
  const name = entry.$reply;
  const field = entry.field;
  if (typeof name !== "string" || !stashName.test(name) ||
      (field !== undefined && (typeof field !== "string" || field.length > 256 || !field.split(".").every((part) => stashName.test(part)))) ||
      Object.keys(entry).some((key) => key !== "$reply" && key !== "field")) {
    throw new UsageError("Use a saved reply name and an optional field name.");
  }
  const json = getCredentialStore().getApiKey(stashKey(account, name));
  if (json === null) throw new ConfigError("The named app reply is missing from the credential store.");
  let reply: unknown;
  try { reply = JSON.parse(json); } catch { throw new ConfigError("The saved app reply is invalid JSON."); }
  for (const part of typeof field === "string" ? field.split(".") : []) {
    if (reply === null || typeof reply !== "object" || !Object.hasOwn(reply, part)) {
      throw new ConfigError("The saved app reply has no field with that name.");
    }
    reply = (reply as Record<string, unknown>)[part];
  }
  return reply;
}

export async function appCall(action: string, operation: string | undefined, opts: Options): Promise<void> {
  const r = reporter(opts);
  if (!["list", "describe", "run", "forget", "set-signing", "forget-signing"].includes(action)) {
    throw new UsageError("Use list, describe, run, forget, set-signing or forget-signing.");
  }
  if (action === "list" || action === "describe") {
    if (opts.data !== undefined || opts.dataFile !== undefined || opts.saveAs || opts.file || opts.dryRun || opts.yes) {
      throw new UsageError("List and describe only show app contracts.");
    }
    const catalog = await loadCatalog();
    if (action === "list") {
      if (operation) throw new UsageError("List takes no app operation.");
      const routes = Object.keys(catalog.routes);
      r.result(routes, routes.join("\n"));
    } else {
      const description = describe(catalog, contractFor(catalog, operation));
      r.result(description, JSON.stringify(description, null, 2));
    }
    return;
  }
  const cfg = resolveConfig(opts);
  if (action !== "run") {
    assertWritable(opts);
    const hasJson = opts.data !== undefined || opts.dataFile !== undefined;
    const isReply = action === "forget";
    const isSave = action === "set-signing";
    const service = operation === "iam" || operation === "analytics" ? operation : undefined;
    if (opts.saveAs || opts.file || (!isSave && hasJson) ||
      (isReply ? !operation || !stashName.test(operation) : !service)) {
      throw new UsageError(isReply ? "Enter one saved app reply name." : "Choose the iam or analytics service.");
    }
    if (isSave && opts.data !== undefined && opts.data !== "-" && !opts.data.startsWith("@")) {
      throw new UsageError("Read the signing keys from standard input or a private JSON file.");
    }
    const keys = isSave ? signingKeys.safeParse(await readJsonBody(opts)) : undefined;
    if (keys && !keys.success) throw new UsageError("Supply access and signing strings in a JSON object.");
    const message = isReply ? "Remove the saved app reply from the credential store."
      : `${isSave ? "Save" : "Remove"} the ${service} signing keys in the credential store.`;
    if (opts.dryRun) {
      printDryRun(dryRunSummary(true, message), true, r);
      return;
    }
    const confirmed = await confirmDestructive(message, opts);
    if (!confirmed.confirmed) {
      const outcome = abortOutcome(confirmed.reason, "The credential store was left as it was.");
      r.result(outcome, outcome.hint ?? outcome.summary);
      if (!outcome.ok) process.exitCode = 1;
      return;
    }
    const store = getCredentialStore();
    const key = isReply ? stashKey(cfg.account, operation!) : signingKey(cfg.account, service!);
    const before = store.getApiKey(key);
    const value = keys?.success ? JSON.stringify(keys.data) : null;
    if (value !== null) store.setApiKey(key, value);
    else if (before !== null) store.deleteApiKey(key);
    if (store.getApiKey(key) !== value) throw new ConfigError("Could not verify the credential store change.");
    printDryRun(dryRunSummary(before !== value, "Verified the credential store."), false, r);
    return;
  }

  const contract = contractFor(await loadCatalog(), operation);
  const saveAs = opts.saveAs;
  if (saveAs !== undefined && !stashName.test(saveAs)) throw new UsageError("Enter a short name for the saved app reply.");
  const changes = contract.method !== "GET" || saveAs !== undefined;
  if (changes) assertWritable(opts);
  if (Boolean(contract.formFile) !== Boolean(opts.file)) {
    throw new UsageError(contract.formFile ? "Name the upload with --file." : "This app request has no file upload.");
  }
  const request = prepareCloudRequest(contract, useSavedValues((await readJsonBody(opts)) ?? {}, cfg.account));
  const summary = `Run TP-Link app operation ${contract.source}.`;
  if (opts.dryRun) {
    printDryRun(dryRunSummary(changes, summary), true, r, { method: contract.method, path: contract.path });
    return;
  }
  if (changes) {
    const confirmed = await confirmDestructive(summary, opts);
    if (!confirmed.confirmed) {
      const outcome = abortOutcome(confirmed.reason, "The app operation was cancelled.");
      r.result(outcome, outcome.hint ?? outcome.summary);
      if (!outcome.ok) process.exitCode = 1;
      return;
    }
  }

  const signing = contract.signing && readSigning(cfg.account, contract.signing);
  const file = contract.formFile && opts.file ? await encodeFile(opts.file, contract.formFile) : undefined;
  const vendor = cloud(cfg, r);
  const session = contract.anonymous ? undefined : await vendor.login(readAccount(cfg));
  let answer: unknown;
  if (contract.service === "signed") {
    const body = request.body as object | undefined;
    answer = await vendor.signedAppRequest(request.path, body, session);
  } else if (contract.service === "legacy") {
    if (!session || !contract.rpcMethod) throw new ConfigError("The legacy request needs an authenticated account.");
    answer = await vendor.legacyAppRequest(session, contract.rpcMethod, request.body as object, request.deviceId);
  } else {
    if (!session) throw new ConfigError("This app operation needs a signed-in TP-Link account.");
    const app = contract.serverByThing && request.thingId
      ? await vendor.thingService(session, request.thingId)
      : await vendor.appService(session, contract.service, contract.withoutToken);
    const headers: Record<string, string> = { ...contract.headers, ...request.headers };
    if (contract.sessionTokenHeader) headers.Authorization = session.token;
    let body = request.body;
    if (contract.service === "oauth") body = { ...body as object, token: session.token };
    if (contract.service === "analytics") body = { ...body as object, accountId: session.accountId! };
    if (contract.service === "iam" && Object.hasOwn(contract.query, "accountId")) request.params.accountId = session.accountId!;
    if (contract.service === "iam" && contract.source.endsWith(".uploadShowedTask")) {
      body = { ...body as object, accountId: session.accountId! };
    }
    const payload = body === undefined ? contract.method === "GET" ? "" : "{}" : JSON.stringify(body);
    if (signing) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const id = "0";
      const path = new URL(request.path, "https://example.invalid").pathname;
      const md5 = createHash("md5").update(payload).digest("base64");
      const signature = createHmac("sha1", signing.signing).update([md5, timestamp, id, path].join("\n")).digest("hex");
      const timeField = contract.signing === "analytics" ? "TimeStamp" : "Timestamp";
      headers["X-Authorization"] = `Id=${id},${timeField}=${timestamp},AccessKey=${signing.access},Signature=${signature}`;
    }
    let rawBody: ArrayBuffer | undefined;
    if (file) {
      rawBody = file.body;
      headers["Content-Type"] = file.mime;
    } else if (contract.service === "analytics") {
      rawBody = Uint8Array.from(gzipSync(payload)).buffer;
      headers["Content-Encoding"] = "gzip";
    }
    if (rawBody) headers["Content-Length"] = String(rawBody.byteLength);
    const params = contract.service === "analytics" || contract.unwrapCloudResult
      ? { ...vendor.cloudQuery(session.token), ...request.params } : request.params;
    answer = (await app.request(request.path, {
      method: contract.method, params, body: rawBody === undefined ? body : undefined, rawBody, headers,
    })).data;
  }
  const result = readCloudResult(contract, answer, { ...request, sessionToken: session?.token });
  if (saveAs) {
    if (result.raw == null) throw new ConfigError("TP-Link returned no app reply to save.");
    const store = getCredentialStore();
    const key = stashKey(cfg.account, saveAs);
    const value = JSON.stringify(result.raw);
    store.setApiKey(key, value);
    if (store.getApiKey(key) !== value) throw new ConfigError("Could not verify the saved app reply.");
  }
  const response = saveAs ? { savedAs: saveAs } : { data: result.safe };
  if (changes) printDryRun(dryRunSummary(contract.method !== "GET" || !!saveAs, "TP-Link confirmed the app request."), false, r, response);
  else r.result(response, JSON.stringify(response, null, 2));
}
