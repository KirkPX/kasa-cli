import { afterEach, describe, expect, it, vi } from "vitest";
import { resetCredentialStore, saveCloudKeyPair } from "../src/auth.js";
import { readCloudKeys } from "../src/cli/commands/cloud.js";

const config = { baseUrl: "https://n-wap.tplinkcloud.com", apiKey: null, account: "test" };

afterEach(() => {
  vi.unstubAllEnvs();
  resetCredentialStore();
});

describe("cloud signing keys", () => {
  it("reads the saved pair without the environment and accepts an override for one run", () => {
    vi.stubEnv("KASA_CLI_CREDENTIAL_STORE", "memory");
    vi.stubEnv("KASA_CLOUD_ACCESS_KEY", undefined);
    vi.stubEnv("KASA_CLOUD_SIGNING_KEY", undefined);
    saveCloudKeyPair(config.account, JSON.stringify({ access: "saved-access", signing: "saved-signing" }));
    expect(readCloudKeys(config)).toEqual({ access: "saved-access", signing: "saved-signing" });
    vi.stubEnv("KASA_CLOUD_ACCESS_KEY", "one-run");
    expect(readCloudKeys(config)).toEqual({ access: "one-run", signing: "saved-signing" });
    expect(() => readCloudKeys({ ...config, account: "other" })).toThrow("KASA_CLOUD_SIGNING_KEY");
  });
});
