import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const distIndex = path.resolve(import.meta.dirname ?? ".", "../dist/index.js");

const dirs: string[] = [];
function tempDir(prefix = "kasa cfg "): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** Put this build first on PATH as `kasa`, so doctor does not depend on what the computer has installed. */
function pathWithThisBuild(): string {
  const bin = tempDir("kasa bin ");
  if (process.platform === "win32") writeFileSync(path.join(bin, "kasa.cmd"), `@node "${distIndex}" %*\r\n`);
  else symlinkSync(distIndex, path.join(bin, "kasa"));
  return [bin, process.env.PATH ?? ""].join(path.delimiter);
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

type Run = { code: number | null; stdout: string; stderr: string };

/** Run the built CLI. stdin is closed unless `input` is given, so nothing can hang on it. */
function run(
  args: string[],
  opts: { env?: Record<string, string>; input?: string; nodeArgs?: string[] } = {}
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...(opts.nodeArgs ?? []), distIndex, ...args], {
      env: { ...process.env, ...opts.env },
      stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout!.on("data", (chunk) => (stdout += chunk));
    child.stderr!.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    if (opts.input !== undefined) child.stdin!.end(opts.input);
  });
}

describe("built binary smoke test", () => {
  it("--help exits 0 and prints usage", async () => {
    const { code, stdout } = await run(["--help"]);
    expect(code).toBe(0);
    expect(stdout).toContain("kasa");
    expect(stdout).toContain("--help");
    expect(stdout).toContain("--version");
    expect(stdout).toContain("login");
    expect(stdout).toContain("logout");
  });

  it("--version matches package.json", async () => {
    const { stdout } = await run(["--version"]);
    const pkg = JSON.parse(readFileSync(path.resolve(path.dirname(distIndex), "../package.json"), "utf-8"));
    expect(stdout.trim()).toBe(pkg.version);
  });

  // A piped run is machine-readable whether or not --json was passed.
  it("doctor exits 0 and emits parseable checks when piped", async () => {
    const { code, stdout } = await run(["doctor", "--install"]);
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout);
    expect(parsed).toHaveProperty("ok");
    const names = parsed.checks.map((c: { name: string }) => c.name);
    expect(names).toContain("Node.js");
    expect(names).toContain("Platform");
    expect(names).toContain("kasa on PATH");
  });

  it("doctor --install keeps its verdict out of stdout", async () => {
    const { stdout, stderr } = await run(["doctor", "--install"]);
    expect(() => JSON.parse(stdout)).not.toThrow();
    expect(stderr).toMatch(/Installed\.|Almost there/);
  });

  it("auth shows status when not signed in", async () => {
    const { code, stdout } = await run(["auth"]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ authenticated: false });
  });

  it("auth rejects a plain non-JSON string for --api-key without corrupting credentials", async () => {
    const file = path.join(tempDir(), "credentials.json");
    const env = { KASA_CLI_CREDENTIAL_STORE: "file", KASA_CLI_CREDENTIALS_FILE: file };
    const failed = await run(["auth", "--login", "--api-key", "not-an-account-json"], { env });
    expect(failed.code).toBe(1);
    expect(failed.stdout).toBe("");
    expect(JSON.parse(failed.stderr)).toMatchObject({ error: true });
    const status = await run(["auth"], { env });
    expect(JSON.parse(status.stdout)).toMatchObject({ authenticated: false });
  });

  it("login takes no site or key argument", async () => {
    const { stdout } = await run(["login", "--help"]);
    expect(stdout).toContain("--paste");
    expect(stdout).toContain("--force");
    expect(stdout).not.toContain("--api-key");
  });

  it("reports a failure with exit code 1 and the whole message on stderr", async () => {
    const { code, stdout, stderr } = await run(["whoami"]);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toMatchObject({ error: true, message: "Not signed in." });
  });
});

describe("settings file", () => {
  it("config path honors the override", async () => {
    const file = path.join(tempDir(), "config.json");
    const { stdout } = await run(["config", "path"], {
      env: { KASA_CLI_CONFIG_FILE: file },
    });
    expect(JSON.parse(stdout)).toEqual({ path: file });
  });

  it("config show reports a broken settings file and doctor survives it", async () => {
    const file = path.join(tempDir(), "config.json");
    writeFileSync(file, JSON.stringify({ readonly: true }));
    const env = { KASA_CLI_CONFIG_FILE: file };

    const failed = await run(["config", "show"], { env });
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("Invalid settings");

    const doctor = await run(["doctor", "--install"], { env });
    expect(doctor.code).toBe(0);
    const check = JSON.parse(doctor.stdout).checks.find((c: { name: string }) => c.name === "Config file");
    expect(check.ok).toBe(false);
    expect(check.fix.join(" ")).toContain("Invalid settings");
  });

  it("reads a settings file at a path with spaces and non-English characters", async () => {
    const dir = path.join(tempDir("kasa tést 日本語 "), "Configuración de prueba");
    mkdirSync(dir);
    const file = path.join(dir, "ajustes 設定.json");
    writeFileSync(file, JSON.stringify({ account: "cuenta-ñ", timeoutMs: 1234 }), "utf-8");

    const { code, stdout } = await run(["config", "show"], {
      env: { KASA_CLI_CONFIG_FILE: file },
    });
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      path: file,
      settings: { account: "cuenta-ñ", timeoutMs: 1234 },
    });
  });
});

describe("closed pipes", () => {
  // console.log swallows a write error by itself, so an ordinary command proves
  // nothing about the listener in src/index.ts. This file loads before the CLI and
  // acts once the command is done, so it reaches the listener the way a direct
  // stream write would (commander, a large result, a progress line).
  function preload(body: string): string {
    const file = path.join(tempDir(), "after-command.mjs");
    writeFileSync(file, `let done = false;
process.on("beforeExit", () => {
  if (done) return;
  done = true;
  ${body}
});
`);
    return pathToFileURL(file).href;
  }

  /** Start the CLI with a reader that closes stdout before the CLI writes anything. */
  function runWithClosedStdout(args: string[], nodeArgs: string[] = []): Promise<Run> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [...nodeArgs, distIndex, ...args], {
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.destroy();
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout: "", stderr }));
    });
  }

  it.each([[["doctor", "--install"]], [["--help"]], [["config", "path"]]])(
    "%j exits 0 with no stack trace when the reader closes early",
    async (args) => {
      const { code, stderr } = await runWithClosedStdout(args);
      expect(stderr).not.toMatch(/EPIPE|Error:|at run/);
      expect(code).toBe(0);
    }
  );

  it("exits 0 when a direct stream write hits the closed pipe", async () => {
    const hook = preload(`process.stdout.write("more output\\n");`);
    const { code, stderr } = await runWithClosedStdout(["config", "path"], ["--import", hook]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
  });

  it.each(["stdout", "stderr"])("exits 0 on an EPIPE from %s", async (stream) => {
    const hook = preload(
      `process.${stream}.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));`
    );
    const { code } = await run(["config", "path"], { nodeArgs: ["--import", hook] });
    expect(code).toBe(0);
  });

  it("does not hide any other stream error", async () => {
    const hook = preload(
      `process.stdout.emit("error", Object.assign(new Error("disk trouble"), { code: "EIO" }));`
    );
    const { code, stderr } = await run(["config", "path"], { nodeArgs: ["--import", hook] });
    expect(code).not.toBe(0);
    expect(stderr).toContain("disk trouble");
  });
});

describe("Ctrl-C at a prompt", () => {
  // Standard input is a pipe here, so this file makes it act as a terminal. The CLI
  // then reads the Ctrl-C byte the way it reads a real key press.
  function fakeTerminal(): string {
    const file = path.join(tempDir(), "fake-terminal.mjs");
    writeFileSync(file, `process.stdin.isTTY = true;
process.stdin.setRawMode = (mode) => {
  process.stderr.write("raw mode: " + mode + "\\n");
  return process.stdin;
};
`);
    return pathToFileURL(file).href;
  }

  it("exits 130 and restores typing", async () => {
    const { code, stdout, stderr } = await run(["login", "--paste"], {
      input: "\x03",
      nodeArgs: ["--import", fakeTerminal()],
      env: { KASA_EMAIL: "tester@example.test" },
    });
    expect(code).toBe(130);
    expect(stdout).toBe("");
    expect(stderr).toContain("Cancelled.");
    expect(stderr).not.toContain("Error:");
    expect(stderr).toContain("raw mode: true");
    expect(stderr.lastIndexOf("raw mode: false")).toBeGreaterThan(stderr.lastIndexOf("raw mode: true"));
  });
});

describe("bare command", () => {
  it("verifies account sign-in before saving, then shows help", async () => {
    const file = path.join(tempDir(), "sub", "credentials.json");
    let origin = "";
    const fakeCloud = createServer((request, response) => {
      request.resume();
      const result = request.url?.includes("/getAccountStatusAndUrl")
        ? { appServerUrl: origin } : { token: "a-fake-session" };
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ error_code: 0, result }));
    });
    await new Promise<void>((resolve) => fakeCloud.listen(0, "127.0.0.1", resolve));
    const address = fakeCloud.address();
    if (address && typeof address === "object") origin = `http://127.0.0.1:${address.port}`;
    const env = {
      KASA_CLI_CREDENTIAL_STORE: "file",
      KASA_CLI_CREDENTIALS_FILE: file,
      KASA_BASE_URL: origin,
      KASA_EMAIL: "tester@example.test",
    };
    try {
      const first = await run([], { env, input: "test-account-password\n" });
      expect(first.code).toBe(0);
      expect(JSON.parse(first.stdout)).toMatchObject({ loggedIn: true, credentialStore: "file" });
      expect(first.stdout + first.stderr).not.toContain("test-account-password");
      const second = await run([], { env: { ...env, KASA_EMAIL: "" } });
      expect(second.code).toBe(0);
      expect(second.stdout).toContain("Usage: kasa");
    } finally {
      fakeCloud.closeAllConnections();
      fakeCloud.close();
    }
  });

  it("fails cleanly when sign-in gets no password", async () => {
    const { code, stdout, stderr } = await run([], { env: { KASA_EMAIL: "tester@example.test" } });
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toMatchObject({ error: true, message: "Enter the TP-Link account password." });
  });

  it("shows help when sign-in comes from the environment", async () => {
    const { code, stdout } = await run([], { env: {
      KASA_EMAIL: "tester@example.test", KASA_PASSWORD: "example-password",
    } });
    expect(code).toBe(0);
    expect(stdout).toContain("Usage: kasa");
  });
});

it("shares saved sign-ins across commands, refreshes once, and clears them on logout", async () => {
  const dir = tempDir();
  const file = path.join(dir, "credentials.json");
  const settings = path.join(dir, "settings.json");
  writeFileSync(settings, '{"discovery":"direct"}');
  let origin = "";
  let token = "access-first";
  let refresh = "refresh-first";
  let terminal: string | null = null;
  let expired = false;
  let unavailable = false;
  const trace: string[] = [];
  const problems: string[] = [];
  const fakeCloud = createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8").on("data", (chunk: string) => { raw += chunk; });
    request.on("end", () => {
      const url = new URL(request.url!, origin);
      const body = raw ? JSON.parse(raw) : {};
      let error_code = 0;
      let result: unknown;
      trace.push(url.pathname);
      switch (url.pathname) {
        case "/api/v2/account/getAccountStatusAndUrl":
          result = { appServerUrl: origin };
          break;
        case "/api/v2/account/login":
          terminal = url.searchParams.get("termID");
          if (!terminal || terminal !== body.terminalUUID || body.refreshTokenNeeded !== true ||
              body.cloudPassword !== "fixture-password") problems.push("wrong login fields");
          response.setHeader("Set-Cookie", ["cloud-fixture=cookie-fixture; Path=/; Max-Age=3600",
            "expired-fixture=discard-fixture; Path=/; Max-Age=0"]);
          result = { token, refreshToken: refresh, accountId: "fixture-account-id", sessionId: "session-fixture",
            deviceKey: "device-fixture", refreshExpiresIn: 3600 };
          break;
        case "/api/v2/account/getAccountInfo":
          if (body.cloudPassword || body.cloudUserName !== "tester@example.test") problems.push("wrong account check");
          if (url.searchParams.get("termID") !== terminal) problems.push("changed terminal ID");
          if (request.headers.cookie !== "cloud-fixture=cookie-fixture") problems.push("wrong account session cookie");
          if (unavailable) response.statusCode = 503;
          else if (expired || url.searchParams.get("token") !== token) error_code = -20651;
          else result = { accountId: "fixture-account-id" };
          break;
        case "/":
          if (body.method !== "refreshToken" || body.params?.refreshToken !== refresh ||
              body.params?.terminalUUID !== terminal || !expired) problems.push("wrong refresh request");
          token = "access-renewed";
          refresh = "refresh-renewed";
          expired = false;
          result = { token, refreshToken: refresh, refreshExpiresIn: 3600 };
          break;
        case "/api/v2/common/getDeviceList":
          if (unavailable) { response.statusCode = 503; break; }
          if (expired || url.searchParams.get("token") !== token) { error_code = -20651; break; }
          if (request.headers.cookie !== "cloud-fixture=cookie-fixture") problems.push("wrong device list session cookie");
          result = { deviceList: [] };
          break;
        default:
          problems.push("unexpected endpoint");
          error_code = -1;
      }
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ error_code, result }));
    });
  });
  await new Promise<void>((resolve) => fakeCloud.listen(0, "127.0.0.1", resolve));
  const address = fakeCloud.address();
  if (address && typeof address === "object") origin = `http://127.0.0.1:${address.port}`;
  const env = {
    PATH: pathWithThisBuild(),
    KASA_CLI_CREDENTIAL_STORE: "file",
    KASA_CLI_CREDENTIALS_FILE: file,
    KASA_CLI_CONFIG_FILE: settings,
    KASA_BASE_URL: origin,
    KASA_CLOUD_ACCESS_KEY: "",
    KASA_CLOUD_SIGNING_KEY: "",
  };
  try {
    const login = await run(["login", "--paste"], { env: { ...env, KASA_EMAIL: "tester@example.test",
      KASA_PASSWORD: "fixture-password", KASA_CLOUD_ACCESS_KEY: "fixture-access", KASA_CLOUD_SIGNING_KEY: "fixture-signing" } });
    expect(login.code).toBe(0);
    expect(readFileSync(file, "utf8")).toContain("refresh-first");
    const first = await run(["cloud", "--verbose"], { env });
    expect(first.code).toBe(0);
    expect(first.stderr).toContain("Using saved TP-Link session.");
    const next = await run(["whoami", "--verbose"], { env });
    expect(next.code).toBe(0);
    expect(next.stderr).toContain("Using saved TP-Link session.");
    const doctor = await run(["doctor", "--json", "--read-only", "--verbose"], { env });
    expect(doctor.code).toBe(0);
    expect(doctor.stderr).toContain("Using saved TP-Link session.");
    const parallel = await Promise.all([run(["cloud", "--verbose"], { env }), run(["doctor", "--json", "--verbose"], { env })]);
    expect(parallel.map((call) => call.code)).toEqual([0, 0]);
    for (const call of [first, next, doctor, ...parallel]) {
      expect(call.stderr).toContain("Using saved TP-Link session.");
      expect(call.stderr).not.toContain("Signing in to TP-Link.");
    }
    expect(trace.filter((route) => route === "/api/v2/account/login")).toHaveLength(1);
    expect(trace.filter((route) => route === "/")).toHaveLength(0);
    // Only `whoami` probes getAccountInfo; `cloud` and `doctor` trust the non-expired saved session.
    expect(trace.filter((route) => route === "/api/v2/account/getAccountInfo")).toHaveLength(1);

    unavailable = true;
    expect((await run(["cloud"], { env })).code).toBe(1);
    expect(readFileSync(file, "utf8")).toContain("access-first");
    unavailable = false;
    expired = true;
    const calls = await Promise.all([run(["cloud"], { env }), run(["whoami"], { env })]);
    expect(calls.map((call) => call.code)).toEqual([0, 0]);
    expect(trace.filter((route) => route === "/")).toHaveLength(1);
    expect(trace.filter((route) => route === "/api/v2/account/login")).toHaveLength(1);
    expect(trace.filter((route) => route === "/api/v2/account/getAccountStatusAndUrl")).toHaveLength(1);
    expect(readFileSync(file, "utf8")).toContain("refresh-renewed");
    const stored = JSON.parse(JSON.parse(readFileSync(file, "utf8"))["apiKey:cloudSession:default"]);
    expect(stored).toMatchObject({ sessionId: "session-fixture", deviceKey: "device-fixture",
      refreshExpiresAt: expect.any(Number), cookies: [{ expiresAt: expect.any(Number), value: "cookie-fixture" }] });
    expect(problems).toEqual([]);
    for (const call of [login, first, ...calls]) {
      expect(call.stdout + call.stderr).not.toMatch(/access-first|access-renewed|refresh-first|refresh-renewed|fixture-password|cookie-fixture|session-fixture|device-fixture/);
    }
    expect((await run(["auth", "--logout"], { env })).code).toBe(0);
    expect(readFileSync(file, "utf8")).not.toMatch(/cloudSession|fixture-password|refresh-renewed/);
    const count = trace.length;
    expect((await run(["cloud"], { env })).code).toBe(1);
    expect(trace).toHaveLength(count);
  } finally {
    fakeCloud.closeAllConnections();
    fakeCloud.close();
  }
});

describe("guarded setup", () => {
  const setup = ["setup", "Demo Wi-Fi", "--mac", "00:11:22:33:44:55"];
  it("previews without credentials or a device connection", async () => {
    const { code, stdout } = await run([...setup, "--dry-run"]);
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, dryRun: true, changed: false });
  });
  it("refuses a non-interactive write without confirmation", async () => {
    const { code, stdout } = await run(setup);
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ ok: false, aborted: true, changed: false });
  });
  it("refuses a confirmed write in read-only mode", async () => {
    const { code, stderr } = await run([...setup, "--yes", "--read-only"]);
    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({ error: true, message: expect.stringContaining("Read-only") });
  });
});

describe("home doctor command contract", () => {
  it("prints one report for a dry-run on a fictional offline plug", async () => {
    const hook = path.join(tempDir(), "fake-discovery.mjs");
    writeFileSync(hook, `
      import dgram from "node:dgram";
      import { syncBuiltinESMExports } from "node:module";
      import { EventEmitter } from "node:events";
      dgram.createSocket = () => new class extends EventEmitter {
        bind(_port, _host, ready) { ready(); }
        setBroadcast() {}
        send() {}
        close() {}
      }();
      syncBuiltinESMExports();
    `);
    const { code, stdout, stderr } = await run([
      "doctor", "--json", "--repair", "--dry-run", "--device", "00:11:22:33:44:55",
      "--model", "EP25", "--address", "192.168.10.9", "--ssid", "Example Wi-Fi",
    ], { nodeArgs: ["--import", pathToFileURL(hook).href] });
    expect(code).toBe(1);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toMatchObject({
      ok: false, cli: "kasa",
      devices: [{ id: "00:11:22:33:44:55", local: "no-answer", lastSeen: null }],
      findings: expect.arrayContaining([expect.objectContaining({
        id: "kasa.setup-required", fix: expect.objectContaining({ action: "kasa.setup" }),
        repair: expect.objectContaining({ attempted: false, detail: expect.stringContaining("DRY RUN") }),
      })]),
    });
  });
});
