import { createServer } from "node:http";
import { expect, it } from "vitest";
import { devicePost } from "../src/client-local-http.js";

it("uses the capitalized Content-Length required by Kasa's local HTTP server", async () => {
  let headerNames: string[] = [];
  const server = createServer((req, res) => {
    headerNames = req.rawHeaders;
    req.resume();
    res.setHeader("Set-Cookie", ["TP_SESSIONID=fixture", "TIMEOUT=5"]);
    res.end("reply");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const { body, headers } = await devicePost(`127.0.0.1:${port}`, "/app/handshake1",
      Buffer.alloc(16), "Fixture", 2000, { "Content-Type": "application/octet-stream" });
    expect(headerNames).toContain("Content-Length");
    expect(headerNames).not.toContain("content-length");
    expect(body.toString()).toBe("reply");
    expect(headers.getSetCookie()).toEqual(["TP_SESSIONID=fixture", "TIMEOUT=5"]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
