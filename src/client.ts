// HTTP client. One place that talks to the API, so timeout, retry, auth, and error redaction are
// uniform. Every request has an explicit timeout; retries are limited and visible; errors
// carry operation + status + safe detail. Wire real endpoints as typed methods at the bottom.

import { ApiError, NetworkError, TimeoutError, UsageError } from "./errors.js";

export type ClientOptions = {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  hideErrorDetails?: boolean;
  fetcher?: typeof fetch;
  defaultHeaders?: Record<string, string>;
  onRetry?: (info: RetryInfo) => void;
};

export type RetryInfo = {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  status: number;
  operation: string;
};

export type RequestMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type QueryValue = string | number | boolean;
export type QueryParams = Record<string, QueryValue | QueryValue[] | undefined>;

export type RequestOptions = {
  method?: RequestMethod;
  body?: unknown;
  rawBody?: ArrayBuffer;
  params?: QueryParams;
  headers?: Record<string, string>;
  onHeaders?: (headers: Headers) => void;
};

export type ApiResponse<T = unknown> = {
  status: number;
  data: T | null;
};

export class ApiClient {
  private readonly fetcher?: typeof fetch;
  private readonly defaultHeaders: Record<string, string>;
  private readonly hideErrorDetails: boolean;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly onRetry?: (info: RetryInfo) => void;

  constructor(options: ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.hideErrorDetails = options.hideErrorDetails ?? false;
    this.fetcher = options.fetcher;
    this.defaultHeaders = options.defaultHeaders ?? {};
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = options.maxRetries ?? 3;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 1_000;
    this.onRetry = options.onRetry;
  }

  async request<T = unknown>(
    path: string,
    opts: RequestOptions = {}
  ): Promise<ApiResponse<T>> {
    const { method = "GET", body, rawBody, params, headers: extraHeaders } = opts;
    if (body !== undefined && rawBody !== undefined) throw new UsageError("Choose JSON or binary request data.");
    const url = buildUrl(this.baseUrl, path, params);
    const operation = `${method} ${path}`;

    for (let attempt = 1; ; attempt++) {
      const { response, data } = await this.fetchWithTimeout(url, operation, {
        method,
        headers: {
          Accept: "application/json",
          ...this.authHeader(),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...this.defaultHeaders,
          ...extraHeaders,
        },
        ...(rawBody !== undefined ? { body: rawBody } : body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

      if (response.ok) {
        opts.onHeaders?.(response.headers);
        return { status: response.status, data: data as T | null };
      }

      const delayMs = retryDelayMs(response, attempt, this.retryBaseDelayMs);
      if (isRetryable(response.status, method) && attempt < this.maxRetries && delayMs <= MAX_RETRY_WAIT_MS) {
        this.onRetry?.({
          attempt,
          maxRetries: this.maxRetries,
          delayMs,
          status: response.status,
          operation,
        });
        await sleep(delayMs);
        continue;
      }

      throw new ApiError({
        status: response.status,
        statusText: response.statusText,
        operation,
        safeDetail: response.status === 429 && response.headers.has("retry-after")
          ? `The service is limiting requests. Try again in ${Math.ceil(retryDelayMs(response, attempt, this.retryBaseDelayMs) / 1000)} seconds.`
          : this.hideErrorDetails ? "The service rejected the request." : extractSafeDetail(data, this.apiKey),
      });
    }
  }

  /**
   * Send one request and read its reply, both inside one time limit. A reply that
   * starts quickly and then stalls is stopped too, not only one that never starts.
   */
  private async fetchWithTimeout(
    url: string,
    operation: string,
    init: RequestInit
  ): Promise<{ response: Response; data: unknown }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await (this.fetcher ?? fetch)(url, { ...init, signal: controller.signal, redirect: "error" });
      return { response, data: await parseResponseBody(response) };
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new TimeoutError({ operation, timeoutMs: this.timeoutMs });
      }
      // fetch reports every network failure as "fetch failed", with the reason,
      // such as ENOTFOUND, on `cause`.
      if (error instanceof TypeError) {
        throw new NetworkError({ operation, host: new URL(url).host, cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Bearer auth by default. Switch to Basic/other here if the API requires it.
   * fetch drops Authorization on a redirect to another host, but it keeps a custom
   * header. If the key moves to one, stop following redirects to other hosts.
   */
  private authHeader(): Record<string, string> {
    return this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {};
  }


}

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * The full address for a request. It must stay on the signed-in service, because
 * every request carries the API key. A path such as `//other.example/x`, or a full
 * address elsewhere, would otherwise send the key to that host.
 *
 * A path with one leading slash stays under the base URL, so `/me` on
 * `https://api.example.com/v1` is `/v1/me`.
 */
export function buildUrl(
  base: string,
  path: string,
  params?: QueryParams
): string {
  let root: URL;
  let url: URL;
  try {
    root = new URL(base.replace(/\/*$/, "/"));
    url = new URL(/^\/(?![/\\])/.test(path) ? path.slice(1) : path, root);
  } catch {
    throw new UsageError(
      `Cannot build a request address from "${path}" on "${base}".`,
      "Check the base URL. `kasa doctor` shows the one in use."
    );
  }
  if (url.origin !== root.origin) {
    throw new UsageError(
      `Refusing to send a request to ${url.host}: requests go only to ${root.host}.`,
      "Pass a path on this service, such as /me."
    );
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) {
        url.searchParams.delete(k);
        for (const item of v) url.searchParams.append(k, String(item));
      } else if (v !== undefined) {
        url.searchParams.set(k, String(v));
      }
    }
  }
  return url.toString();
}

async function sleep(ms: number): Promise<void> {
  const until = Date.now() + ms;
  do {
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(Math.max(0, until - Date.now()), 2_147_483_647)));
  } while (Date.now() < until);
}

/** Replaying one of these cannot create or change anything. */
const IDEMPOTENT: ReadonlySet<RequestMethod> = new Set<RequestMethod>(["GET"]);

/**
 * 429 is always safe to retry: the request was rejected, so nothing was applied.
 * 5xx is safe only on an idempotent method. A 500 from a POST may have created the
 * record before it failed to answer, so replaying it could create a duplicate.
 */
export function isRetryable(status: number, method: RequestMethod): boolean {
  if (status === 429) return true;
  if (status >= 500 && status < 600) return IDEMPOTENT.has(method);
  return false;
}

/**
 * The longest wait before a retry. A service can ask for an hour. Sleeping that long
 * looks like a hang, so the command stops and reports the refusal instead.
 */
const MAX_RETRY_WAIT_MS = 60_000;

/**
 * Retry-After wins: the server is saying when it will be ready. Otherwise back off
 * exponentially with jitter, so many clients do not retry at the same moment.
 */
function retryDelayMs(
  response: Response,
  attempt: number,
  baseMs: number,
  capMs = 30_000
): number {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  const backoff = Math.min(baseMs * 2 ** (attempt - 1), capMs);
  return Math.round(backoff * (0.5 + Math.random() * 0.5));
}

async function parseResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const ct = response.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) return null;
  try {
    return await response.json();
  } catch (error) {
    // A timeout while the reply arrives must reach the caller as a timeout.
    if (error instanceof Error && error.name === "AbortError") throw error;
    return null;
  }
}

/**
 * The service's own reason for a refusal. It is what tells a person which field
 * was wrong, so it is shown whole, with only the key removed. Add your API's
 * error shape here if it uses other names.
 */
export function extractSafeDetail(data: unknown, apiKey?: string): string {
  if (typeof data === "string" && data.trim() && !data.trimStart().startsWith("<")) {
    return tidy(data, apiKey);
  }
  if (!data || typeof data !== "object") return "no response detail";
  const obj = data as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["message", "MESSAGE", "error", "msg"]) {
    if (typeof obj[key] === "string" && obj[key]) parts.push(obj[key] as string);
  }
  if (Array.isArray(obj.errors)) {
    for (const item of obj.errors.slice(0, 3)) {
      if (typeof item === "string") parts.push(item);
      else if (item && typeof item === "object") {
        const e = item as Record<string, unknown>;
        const text = [e.title, e.detail ?? e.message].filter((x) => typeof x === "string" && x).join(": ");
        if (text) parts.push(text);
      }
    }
  }
  return parts.length ? tidy(parts.join("; "), apiKey) : "no response detail";
}

function tidy(text: string, apiKey?: string): string {
  let out = text.replace(/\s+/g, " ").trim();
  if (apiKey) out = out.split(apiKey).join("****");
  return out.length > 300 ? `${out.slice(0, 297)}...` : out;
}
