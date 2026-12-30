import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
  removeTemporaryDirectoryAfter,
  sqliteProbeCommand,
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
    const execPath = "C:\\tools\\node\\node.exe";
    const install = npmInstallCommand({
      platform: "win32",
      execPath,
      npmArgs,
      exists: (candidate) => candidate.endsWith("npm-cli.js"),
    });
    assert.equal(install.command, execPath);
    // The entry is derived with the host `path` module; only Windows resolves this
    // literal to an absolute path.
    assert.equal(
      install.args[0],
      path.join(path.dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    );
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

  it("passes fs-level retry options for short Windows handle windows", async () => {
    const rmCalls = [];
    const rm = (dir, options) => {
      rmCalls.push(options);
    };
    await removeTemporaryDirectory("/tmp/dir", { rm });
    assert.equal(rmCalls.length, 1);
    assert.equal(rmCalls[0].maxRetries, 4);
    assert.equal(rmCalls[0].retryDelay, 100);
  });
});

describe("sqlite installation probe", () => {
  it("invokes node with the installed package as the module resolution root", () => {
    const probe = sqliteProbeCommand({ execPath: "C:\\tools\\node.exe", installed: "C:\\install" });
    assert.equal(probe.command, "C:\\tools\\node.exe");
    assert.equal(probe.args[0], "-e");
    assert.match(probe.args[1], /better-sqlite3/);
    assert.equal(probe.options.cwd, "C:\\install");
  });

  it("resolves better-sqlite3 from the installation in a child process", () => {
    const home = mkdtempSync(path.join(tmpdir(), "mcode-sqlite-probe-"));
    try {
      const installed = path.join(home, "installed");
      mkdirSync(path.join(installed, "node_modules", "better-sqlite3"), { recursive: true });
      writeFileSync(
        path.join(installed, "node_modules", "better-sqlite3", "package.json"),
        JSON.stringify({ name: "better-sqlite3", main: "index.js" }),
      );
      writeFileSync(
        path.join(installed, "node_modules", "better-sqlite3", "index.js"),
        "module.exports = class Database { prepare() { return { get: () => ({ value: 42 }) }; } close() {} };",
      );
      const probe = sqliteProbeCommand({ execPath: process.execPath, installed });
      const output = execFileSync(probe.command, probe.args, {
        cwd: probe.options.cwd,
        encoding: "utf8",
      });
      assert.equal(output.trim(), "42");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("post-step temporary directory cleanup", () => {
  it("never replaces the original step failure with cleanup contention", async () => {
    const warnings = [];
    const remove = async () => {
      throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
    };
    await removeTemporaryDirectoryAfter(new Error("sqlite probe failed"), "/tmp/dir", {
      remove,
      warn: (message) => warnings.push(message),
    });
    assert.deepEqual(warnings, ["Temporary directory cleanup failed: EPERM: operation not permitted"]);
  });

  it("reports a leftover directory as the failing step after a successful run", async () => {
    const reported = [];
    const remove = async () => {
      throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
    };
    await assert.rejects(
      removeTemporaryDirectoryAfter(null, "/tmp/dir", { remove, reportFailure: (error) => reported.push(error) }),
      /Temporary directory cleanup failed: EBUSY: resource busy/,
    );
    assert.equal(reported.length, 1);
    assert.match(reported[0].message, /Temporary directory cleanup failed/);
  });
});
