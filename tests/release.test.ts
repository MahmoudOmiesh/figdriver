import { describe, expect, test } from "bun:test";
import { distTagOf, extractReleaseNotes, parseSemver, resolveNextVersion } from "../scripts/release";

describe("parseSemver", () => {
  test("parses stable and prerelease versions", () => {
    expect(parseSemver("0.1.0")).toEqual({ major: 0, minor: 1, patch: 0, prerelease: undefined });
    expect(parseSemver("1.2.3-beta.4")).toEqual({ major: 1, minor: 2, patch: 3, prerelease: "beta.4" });
  });

  test("rejects malformed versions", () => {
    expect(parseSemver("v0.1.0")).toBeUndefined();
    expect(parseSemver("01.2.3")).toBeUndefined();
    expect(parseSemver("1.2")).toBeUndefined();
  });
});

describe("resolveNextVersion", () => {
  test("bumps patch, minor, and major", () => {
    expect(resolveNextVersion("0.1.0", "patch")).toBe("0.1.1");
    expect(resolveNextVersion("0.1.0", "minor")).toBe("0.2.0");
    expect(resolveNextVersion("0.1.0", "major")).toBe("1.0.0");
  });

  test("accepts explicit higher versions and prereleases", () => {
    expect(resolveNextVersion("0.1.0", "0.2.0-beta.1")).toBe("0.2.0-beta.1");
    expect(resolveNextVersion("0.2.0-beta.1", "0.2.0-beta.2")).toBe("0.2.0-beta.2");
    expect(resolveNextVersion("0.2.0-beta.2", "v0.2.0")).toBe("0.2.0");
  });

  test("rejects downgrades, equal versions, and invalid targets", () => {
    expect(() => resolveNextVersion("0.1.0", "0.1.0")).toThrow();
    expect(() => resolveNextVersion("0.2.0", "0.1.9")).toThrow();
    expect(() => resolveNextVersion("0.2.0", "0.2.0-beta.1")).toThrow();
    expect(() => resolveNextVersion("0.1.0", "not-a-version")).toThrow();
  });
});

describe("distTagOf", () => {
  test("maps stable versions to latest and prereleases to their identifier", () => {
    expect(distTagOf("0.1.0")).toBe("latest");
    expect(distTagOf("0.2.0-beta.1")).toBe("beta");
    expect(distTagOf("1.0.0-RC.2")).toBe("rc");
    expect(distTagOf("0.2.0-0")).toBe("next");
  });
});

describe("extractReleaseNotes", () => {
  const sample = [
    "# Changelog",
    "",
    "## Unreleased",
    "",
    "- Pending item",
    "",
    "## 0.2.0 - 2026-12-01",
    "",
    "### Added",
    "",
    "- Automated releases",
    "",
    "## 0.1.0",
    "",
    "First release.",
  ].join("\n");

  test("extracts the matching section body", () => {
    expect(extractReleaseNotes(sample, "0.2.0")).toBe("### Added\n\n- Automated releases");
    expect(extractReleaseNotes(sample, "0.1.0")).toBe("First release.");
  });

  test("returns undefined when the version is missing or empty", () => {
    expect(extractReleaseNotes(sample, "0.3.0")).toBeUndefined();
    expect(extractReleaseNotes("# Changelog\n\n## 0.3.0\n\n## 0.2.0\n\nNotes.\n", "0.3.0")).toBeUndefined();
  });
});
