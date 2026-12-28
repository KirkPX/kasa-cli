import { request } from "node:http";
import { ApiError, ConfigError, NetworkError, TimeoutError } from "./errors.js";

export function devicePost(
  host: string, path: string, body: Buffer, operation: string, timeoutMs: number,
  headers: Record<string, string>,
): Promise<{ body: Buffer; headers: Headers }> {
  // Some plugs and switches reject the lowercase Content-Length sent by fetch.
  // The device's session cookie works across sockets, so each request can close its own.
  const signal = AbortSignal.timeout(timeoutMs);
  return new Promise((resolve, reject) => {
    const fail = (cause: unknown) => reject(signal.aborted
      ? new TimeoutError({ operation, timeoutMs }) : new NetworkError({ operation, host, cause }));
    const req = request(`http://${host}${path}`, {
      method: "POST", agent: false, signal,
      headers: { ...headers, "Content-Length": body.length },
    }, (response) => {
      const status = response.statusCode ?? 502;
      if (status < 200 || status >= 300) {
        response.destroy();
        reject(new ApiError({
          status, statusText: response.statusMessage ?? "", operation, safeDetail: "Device request failed.",
        }));
        return;
      }
      const resultHeaders = new Headers();
      for (const [key, value] of Object.entries(response.headers)) {
        if (typeof value === "string") resultHeaders.set(key, value);
        else if (value) for (const item of value) resultHeaders.append(key, item);
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 1_000_000) {
          reject(new ConfigError("The local device reply is too large."));
          response.destroy();
        } else {
          chunks.push(chunk);
        }
      });
      response.on("end", () => resolve({ body: Buffer.concat(chunks), headers: resultHeaders }));
      response.on("error", fail);
    });
    req.on("error", fail);
    req.end(body);
  });
}

export function parseDeviceJson(data: Buffer): unknown {
  try {
    return JSON.parse(data.toString("utf8"));
  } catch {
    throw new ConfigError("The device sent an invalid reply.");
  }
}
