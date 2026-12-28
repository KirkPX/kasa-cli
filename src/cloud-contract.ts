import { z } from "zod";
import type { AppService, AppSigning } from "./client-cloud.js";
import { type QueryParams, type RequestMethod } from "./client.js";
import { ConfigError, UsageError, safeErrorMessage } from "./errors.js";

type Shape = "empty" | "json" | "string" | "boolean" | "integer" | "number"
  | ["list" | "map" | "strings", Shape] | ["ref", string];
type Fields = Record<string, Shape>;
type Model = Fields | ["enum", ...string[]];

export type CloudContract = {
  method: RequestMethod;
  path: string;
  service: AppService | "signed" | "legacy";
  source: string;
  pathFields: string[];
  query: Fields;
  queryRequired?: string[];
  body?: Shape;
  result: Shape;
  anonymous?: true;
  withoutToken?: true;
  serverByThing?: true;
  headers?: Record<string, string>;
  inputHeaders?: Fields;
  sessionTokenHeader?: true;
  signing?: AppSigning;
  formFile?: { part: string; filename: string; contentType?: string };
  unwrapCloudResult?: true;
  rpcMethod?: string;
  serverByDevice?: true;
};
export type CloudCatalog = { routes: Record<string, CloudContract>; models: Record<string, Model> };
let loadedCatalog: CloudCatalog | undefined;

/** Load the generated TP-Link app catalog only when an `app-call` operation needs it. */
export async function loadCatalog(): Promise<CloudCatalog> {
  if (!loadedCatalog) {
    loadedCatalog = (await import("./cloud-catalog.json", { with: { type: "json" } }))
      .default as unknown as CloudCatalog;
  }
  return loadedCatalog;
}

const shapeCache = new Map<string, z.ZodType>();
function shapeSchema(shape: Shape, request: boolean): z.ZodType {
  if (typeof shape === "string") {
    switch (shape) {
      case "empty": return z.null().optional();
      case "json": return z.json();
      case "string": return z.string();
      case "boolean": return z.boolean();
      case "integer": return z.number().int();
      case "number": return z.number();
    }
  }
  if (shape[0] === "list") return z.array(shapeSchema(shape[1], request)).max(10_000);
  if (shape[0] === "strings") return z.union([z.string(), z.array(z.string()).max(10_000)]);
  if (shape[0] === "map") return z.record(z.string(), shapeSchema(shape[1], request));
  const id = String(shape[1]);
  const key = `${request ? "request" : "response"}:${id}`;
  const known = shapeCache.get(key);
  if (known) return known;
  const models = loadedCatalog?.models;
  const model = models && Object.hasOwn(models, id) ? models[id] : undefined;
  if (!model) throw new ConfigError("The app contract names an unknown data model.");
  const schema: z.ZodType = Array.isArray(model)
    ? z.enum(model.slice(1))
    : z.lazy(() => {
      const fields = Object.fromEntries(Object.entries(model).map(([name, value]) =>
        [name, shapeSchema(value, request).nullish()]));
      if (request) return z.strictObject(fields);
      const response = z.object(fields);
      if (!Object.keys(fields).length) return response;
      return response.refine((record) => Object.keys(record).length > 0);
    });
  shapeCache.set(key, schema);
  return schema;
}

const input = z.strictObject({
  path: z.record(z.string(), z.string()).optional(),
  query: z.record(z.string(), z.json()).optional(),
  body: z.json().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});
const pathId = /^[A-Za-z0-9_:@.,-]{1,160}$/;
const queryParam = z.union([z.string(), z.number(), z.boolean()]);
const queryEntry = z.union([queryParam, z.array(queryParam)]);
const subtree = z.union([z.record(z.string(), z.json()), z.array(z.json())]);

export function prepareCloudRequest(contract: CloudContract, value: unknown) {
  const parsed = input.safeParse(value);
  if (!parsed.success) throw new UsageError("Use an object with path, query, headers and body fields.");
  const { path = {}, query = {}, headers = {}, body } = parsed.data;
  const pathKeys = contract.pathFields;
  if (Object.keys(path).length !== pathKeys.length ||
      pathKeys.some((name) => !Object.hasOwn(path, name) || !pathId.test(path[name]!) || /^(?:\.|\.\.)$/.test(path[name]!))) {
    throw new UsageError(`Enter these path fields as app identifiers: ${pathKeys.join(", ") || "none"}.`);
  }
  const expanded = contract.path.replace(/\{([\w]+)\}/g, (_, name: string) => encodeURIComponent(path[name]!));
  const requestQuery = z.strictObject(Object.fromEntries(Object.entries(contract.query).map(([name, shape]) => {
    const schema = shapeSchema(shape, true);
    return [name, contract.queryRequired?.includes(name) ? schema : schema.optional()];
  }))).pipe(z.record(z.string(), queryEntry.optional())).safeParse(query);
  if (!requestQuery.success) throw new UsageError("Query fields or types do not match the app contract. Run app-call describe.");
  const expectedHeaders = Object.keys(contract.inputHeaders ?? {});
  if (Object.keys(headers).length !== expectedHeaders.length || expectedHeaders.some((name) =>
    !Object.hasOwn(headers, name) || !/^[\x21-\x7e]{1,8192}$/.test(headers[name]!) ||
    (name === "x-country-code" && !/^[A-Z]{2}$/.test(headers[name]!)))) {
    throw new UsageError("Request headers or values do not match the app contract. Run app-call describe.");
  }
  if (contract.body === undefined && body !== undefined) throw new UsageError("This app operation takes no request body.");
  if (contract.body !== undefined) {
    if (!subtree.safeParse(body).success || !shapeSchema(contract.body, true).safeParse(body).success) {
      throw new UsageError("Body fields or types do not match the app contract. Run app-call describe.");
    }
  }
  const deviceId = contract.serverByDevice ? z.string().regex(pathId)
    .safeParse((body as Record<string, unknown> | undefined)?.deviceId) : undefined;
  if (deviceId && !deviceId.success) throw new UsageError("Enter the cloud device ID in body.deviceId.");
  const params: QueryParams = requestQuery.data;
  return { path: expanded, params, body, headers, thingId: path.thingName, deviceId: deviceId?.data };
}

const secretField = /secret|token|jwt|password|credential|signature|certificate|private.?key|access.?key|api.?key|authorization|auth.?code|cookie|nonce|proof|verifi(?:er|cation).?code|^pin$|^psk$|^key$|^sdp$|url$|uri$/i;
const opaqueString = /^(?:https?:\/\/|wss?:\/\/|matter:|mt:)|\bBearer\s|-----BEGIN |^[a-z0-9_+./=-]{48,}$/i;

function accessSecrets(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(accessSecrets);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) =>
    secretField.test(key) && typeof child === "string" ? [child] : accessSecrets(child));
}

function safeResult(value: unknown, secrets: string[]): unknown {
  if (Array.isArray(value)) return value.map((entry) => safeResult(entry, secrets));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !secretField.test(key))
      .map(([key, child]) => [key, safeResult(child, secrets)]));
  }
  if (typeof value === "string") {
    return opaqueString.test(value) || secrets.some((secret) => secret.length && value.includes(secret))
      ? "[redacted]" : safeErrorMessage(value);
  }
  return value;
}

export function readCloudResult(contract: CloudContract, value: unknown, request: unknown) {
  if (contract.service !== "signed" && contract.service !== "legacy" &&
      typeof value === "object" && value !== null && !Array.isArray(value)) {
    const status = z.object({ error_code: z.number().int().optional(), errorCode: z.number().int().optional() })
      .safeParse(value);
    if (!status.success || status.data.errorCode || status.data.error_code) {
      throw new ConfigError("TP-Link refused the app request.");
    }
  }
  if (contract.unwrapCloudResult) {
    const wrapped = z.object({ error_code: z.literal(0), result: z.unknown().optional() }).safeParse(value);
    if (!wrapped.success) throw new ConfigError("TP-Link returned an invalid cloud response.");
    value = wrapped.data.result;
  }
  if (contract.result === "empty") {
    if (value !== undefined && value !== null && (typeof value !== "object" || Array.isArray(value))) {
      throw new ConfigError("TP-Link did not confirm the app request.");
    }
    return { raw: null, safe: null };
  }
  const result = shapeSchema(contract.result, false).safeParse(value);
  if (!result.success) throw new ConfigError("TP-Link returned a reply that does not match the app contract.");
  const safe = typeof result.data === "string" && /token|credential|signed.?url|authcode|receipt/i.test(contract.source)
    ? "[redacted]" : safeResult(result.data, accessSecrets(request));
  return { raw: result.data, safe };
}
