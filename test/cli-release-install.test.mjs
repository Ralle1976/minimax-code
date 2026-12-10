import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "vitest";

import {
  assertPackagePlatform,
  cliLauncherInvocation,
  failedInstallReport,
  installedPackageRoot,
  npmCliEntryPath,
  npmInstallCommand,
  removeTemporaryDirectory,
  writeInstallReport,
} from "../scripts/lib/cli-release-install.mjs";

const npmArgs = ["install", "--global", "--prefix", "/tmp/prefix", "--no-audit", "archive.tgz"];

describe("release package platform guard", () => {
  it("accepts the supported release hosts", () => {
    for (const platform of ["linux", "darwin", "win32"]) {
      assert.doesNotThrow(() => assertPackagePlatform(platform));
    }
  });

  it("rejects unsupported hosts before any installation runs", () => {
    assert.throws(() => assertPackagePlatform("sunos"), /supports Linux, macOS, and Windows/);
  });
});

describe("npm installation command per platform", () => {
  it("keeps the PATH npm invocation on POSIX", () => {
    const install = npmInstallCommand({ platform: "linux", execPath: "/usr/bin/node", npmArgs });
    assert.deepEqual(install, { command: "npm", args: npmArgs });
  });

  it("launches npm's JavaScript entry with the current Node binary on Windows", () => {
    const install = npmInstallCommand({
      platform: "win32",
      execPath: "C:\\tools\\node\\node.exe",
      npmArgs,
      exists: (candidate) => candidate.endsWith("npm-cli.js"),
    });
    assert.equal(install.command, "C:\\tools\\node\\node.exe");
    assert.equal(install.args[0], "C:\\tools\\node\\node_modules\\npm\\bin\\npm-cli.js");
    assert.deepEqual(install.args.slice(1), npmArgs);
  });
});

describe("npm cli entry discovery", () => {
  it("resolves the sibling npm-cli.js next to the running Node binary", () => {
    const home = mkdtempSync(path.join(tmpdir(), "mcode-npm-entry-"));
    try {
      mkdirSync(path.join(home, "node_modules", "npm", "bin"), { recursive: true });
      const entry = path.join(home, "node_modules", "npm", "bin", "npm-cli.js");
      writeFileSync(entry, "");
      assert.equal(npmCliEntryPath({ execPath: path.join(home, "node.exe") }), entry);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("fails with the searched locations when npm is not adjacent to Node", () => {
    assert.throws(
      () => npmCliEntryPath({ execPath: "C:\\nowhere\\node.exe", exists: () => false }),
      /Cannot locate npm's JavaScript entry/,
    );
  });
});

describe("installation layout per platform", () => {
  it("uses the POSIX lib/node_modules tree", () => {
    assert.equal(
      installedPackageRoot("/tmp/prefix", "linux"),
      path.join("/tmp/prefix", "lib", "node_modules", "@minimax-ai/code"),
    );
  });

  it("places the package directly under the Windows prefix", () => {
    assert.equal(
      installedPackageRoot("C:\\tmp\\prefix", "win32"),
      path.join("C:\\tmp\\prefix", "node_modules", "@minimax-ai/code"),
    );
  });
});

describe("mcode launcher invocation per platform", () => {
  it("executes the POSIX shim directly", () => {
    const launcher = cliLauncherInvocation({ prefix: "/tmp/prefix", platform: "linux" });
    assert.equal(launcher.command, path.join("/tmp/prefix", "bin", "mcode"));
    assert.deepEqual(launcher.args, ["--version"]);
    assert.equal(launcher.options, undefined);
  });

  it("routes the Windows shim through cmd with the quoting contract for spaced paths", () => {
    const prefix = "C:\\Users\\demo\\Temp dir\\install";
    const launcher = cliLauncherInvocation({ prefix, platform: "win32" });
    assert.equal(launcher.command, "cmd.exe");
    assert.deepEqual(launcher.args, [
      "/d",
      "/s",
      "/c",
      `""${path.join(prefix, "mcode.cmd")}" --version"`,
    ]);
    assert.equal(launcher.options.windowsVerbatimArguments, true);
  });
});

describe("failure report", () => {
  it("keeps the report fields and states the failing step", () => {
    const payload = {
      status: "PASS", version: "0.8.5", revision: "abc123", sha256: "deadbeef",
      platform: "win32", arch: "x64", node: "v22.19.0",
    };
    const report = failedInstallReport(payload, new Error("Release archive checksum mismatch"));
    assert.equal(report.status, "FAIL");
    assert.equal(report.error, "Release archive checksum mismatch");
    assert.equal(report.version, "0.8.5");
    assert.equal(report.revision, "abc123");
    assert.equal(report.sha256, "deadbeef");
    assert.equal(report.platform, "win32");
    assert.equal(payload.status, "PASS");
  });

  it("reports non-Error failures as text", () => {
    const report = failedInstallReport({}, "npm install timed out");
    assert.equal(report.status, "FAIL");
    assert.equal(report.error, "npm install timed out");
  });
});

describe("install report writer", () => {
  it("writes package-install.json into a created report directory", () => {
    const home = mkdtempSync(path.join(tmpdir(), "mcode-report-"));
    try {
      const reportDir = path.join(home, "nested", "reports");
      writeInstallReport(reportDir, { status: "PASS", version: "0.8.5" });
      const written = JSON.parse(readFileSync(path.join(reportDir, "package-install.json"), "utf8"));
      assert.deepEqual(written, { status: "PASS", version: "0.8.5" });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("temporary directory removal", () => {
  it("deletes a temporary directory", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "mcode-cleanup-"));
    await removeTemporaryDirectory(home);
    assert.equal(existsSync(home), false);
  });

  it("retries transient Windows lock errors before giving up", async () => {
    const rmCalls = [];
    const rm = (dir, options) => {
      rmCalls.push([dir, options]);
      if (rmCalls.length < 3) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    let slept = 0;
    await removeTemporaryDirectory("/tmp/dir", { rm, sleep: async (ms) => { slept += ms; } });
    assert.equal(rmCalls.length, 3);
    assert.equal(slept, 500);
  });

  it("rethrows errors that are not transient lock contention", async () => {
    const rm = () => {
      throw Object.assign(new Error("readonly"), { code: "EINVAL" });
    };
    await assert.rejects(removeTemporaryDirectory("/tmp/dir", { rm }), /readonly/);
  });

  it("fails after exhausting the retry budget", async () => {
    let calls = 0;
    const rm = () => {
      calls += 1;
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    await assert.rejects(
      removeTemporaryDirectory("/tmp/dir", { rm, attempts: 3, sleep: async () => {} }),
      /busy/,
    );
    assert.equal(calls, 3);
  });
});
