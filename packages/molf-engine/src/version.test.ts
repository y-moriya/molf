import { describe, expect, it } from "vitest";
import {
  checkApiVersionCompatibility,
  MOLF_API_VERSION,
  parseApiVersion,
} from "./version";

describe("API version compatibility", () => {
  it("parses valid major.minor strings and rejects malformed versions", () => {
    expect(parseApiVersion("1.0")).toEqual({ major: 1, minor: 0 });
    expect(parseApiVersion(" 2.15 ")).toEqual({ major: 2, minor: 15 });
    expect(parseApiVersion("0.1")).toEqual({ major: 0, minor: 1 });

    expect(parseApiVersion("")).toBeNull();
    expect(parseApiVersion("1")).toBeNull();
    expect(parseApiVersion("1.0.0")).toBeNull();
    expect(parseApiVersion("01.0")).toBeNull();
    expect(parseApiVersion("v1.0")).toBeNull();
    expect(parseApiVersion("1.-1")).toBeNull();
  });

  it("accepts identical and backward-compatible higher server minor versions", () => {
    expect(
      checkApiVersionCompatibility(MOLF_API_VERSION, MOLF_API_VERSION),
    ).toEqual({
      kind: "compatible",
      clientVersion: MOLF_API_VERSION,
      serverVersion: MOLF_API_VERSION,
    });

    expect(checkApiVersionCompatibility("1.0", "1.3")).toEqual({
      kind: "compatible",
      clientVersion: "1.0",
      serverVersion: "1.3",
    });
  });

  it("rejects major mismatches, older servers, and invalid version strings with actionable messages", () => {
    const majorMismatch = checkApiVersionCompatibility("2.0", "1.5");
    expect(majorMismatch.kind).toBe("incompatible");
    if (majorMismatch.kind === "incompatible") {
      expect(majorMismatch.reason).toBe("major_mismatch");
      expect(majorMismatch.message).toContain("v2.0");
      expect(majorMismatch.message).toContain("v1.5");
    }

    const serverTooOld = checkApiVersionCompatibility("1.2", "1.0");
    expect(serverTooOld.kind).toBe("incompatible");
    if (serverTooOld.kind === "incompatible") {
      expect(serverTooOld.reason).toBe("server_too_old");
      expect(serverTooOld.message).toContain("v1.0");
      expect(serverTooOld.message).toContain("v1.2");
    }

    const invalidVersion = checkApiVersionCompatibility("bad", "1.0");
    expect(invalidVersion.kind).toBe("incompatible");
    if (invalidVersion.kind === "incompatible") {
      expect(invalidVersion.reason).toBe("invalid_version");
      expect(invalidVersion.message).toContain("invalid");
    }
  });
});
