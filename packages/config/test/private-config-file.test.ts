import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  rewritePrivateConfigFileSync,
  writePrivateConfigFileSync,
} from "../src/private-config-file.js";

let root: string;
let file: string;

beforeEach(() => {
  root = fs.mkdtempSync(join(os.tmpdir(), "private-config-write-"));
  file = join(root, "config.yaml");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

// These use the native filesystem on every OS, including Windows.
describe("private config writes", () => {
  it.each([false, true])(
    "creates a missing file (exclusive=%s)",
    (exclusive) => {
      writePrivateConfigFileSync(file, "logLevel: info\n", exclusive);
      expect(fs.readFileSync(file, "utf8")).toBe("logLevel: info\n");
      if (process.platform !== "win32") {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      }
    },
  );

  it.each(["logLevel: info\n", Buffer.from("logLevel: info\n")])(
    "replaces longer content without appending or retaining a suffix",
    (content) => {
      fs.writeFileSync(
        file,
        "logLevel: debug\n# old credentials and trailing data\n",
      );
      writePrivateConfigFileSync(file, content);
      expect(fs.readFileSync(file, "utf8")).toBe("logLevel: info\n");
    },
  );

  it("does not overwrite an existing file in exclusive mode", () => {
    fs.writeFileSync(file, "original");
    expect(() =>
      writePrivateConfigFileSync(file, "replacement", true),
    ).toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe("original");
  });

  it.each(["fchmodSync", "ftruncateSync"] as const)(
    "closes the descriptor and stops writing when %s fails",
    (operation) => {
      fs.writeFileSync(file, "original");
      const failure = Object.assign(new Error("synthetic failure"), {
        code: "EPERM",
      });
      vi.spyOn(fs, operation).mockImplementation(() => {
        throw failure;
      });
      const write = vi.spyOn(fs, "writeFileSync");
      const close = vi.spyOn(fs, "closeSync");
      expect(() => writePrivateConfigFileSync(file, "replacement")).toThrow(
        failure,
      );
      expect(write).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledTimes(1);
      expect(fs.readFileSync(file, "utf8")).toBe("original");
    },
  );

  it("propagates a write failure and closes the descriptor", () => {
    const failure = new Error("synthetic write failure");
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
      throw failure;
    });
    const close = vi.spyOn(fs, "closeSync");
    expect(() => writePrivateConfigFileSync(file, "replacement")).toThrow(
      failure,
    );
    expect(close).toHaveBeenCalledTimes(1);
  });
});

// Crash-consistent rewrites use the native filesystem on every OS, including
// Windows. A failed rewrite must never truncate or partially replace the
// original document.
describe("private config rewrites", () => {
  it("replaces content via rename and leaves no temporary file", () => {
    fs.writeFileSync(file, "logLevel: debug\n# old trailing data\n");
    rewritePrivateConfigFileSync(file, "logLevel: info\n");
    expect(fs.readFileSync(file, "utf8")).toBe("logLevel: info\n");
    expect(fs.readdirSync(root)).toEqual(["config.yaml"]);
    if (process.platform !== "win32") {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it.each(["openSync", "fchmodSync", "writeFileSync", "fsyncSync", "renameSync"] as const)(
    "keeps the original document and removes the temp file when %s fails",
    (operation) => {
      fs.writeFileSync(file, "original");
      const failure = Object.assign(new Error("synthetic failure"), {
        code: "EPERM",
      });
      vi.spyOn(fs, operation).mockImplementation(() => {
        throw failure;
      });
      expect(() => rewritePrivateConfigFileSync(file, "replacement")).toThrow(
        failure,
      );
      expect(fs.readFileSync(file, "utf8")).toBe("original");
      expect(fs.readdirSync(root)).toEqual(["config.yaml"]);
    },
  );

  it("rethrows the original error with its errno instead of a generic write error", () => {
    fs.writeFileSync(file, "original");
    const failure = Object.assign(new Error("synthetic failure"), {
      code: "EBUSY",
    });
    vi.spyOn(fs, "fsyncSync").mockImplementation(() => {
      throw failure;
    });
    let caught: unknown;
    try {
      rewritePrivateConfigFileSync(file, "replacement");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(failure);
    expect((caught as NodeJS.ErrnoException).code).toBe("EBUSY");
  });

  it("retries a transient Windows rename lock, but not on POSIX", () => {
    fs.writeFileSync(file, "original");
    const failure = Object.assign(new Error("synthetic lock"), {
      code: "EPERM",
    });
    const rename = vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw failure;
    });
    expect(() => rewritePrivateConfigFileSync(file, "replacement")).toThrow(
      failure,
    );
    // win32: initial attempt + 4 retries. POSIX: the retry wrapper is a no-op.
    expect(rename).toHaveBeenCalledTimes(process.platform === "win32" ? 5 : 1);
    expect(fs.readFileSync(file, "utf8")).toBe("original");
    expect(fs.readdirSync(root)).toEqual(["config.yaml"]);
  });

  it.skipIf(process.platform !== "win32")(
    "publishes the rewrite once a transient rename lock clears",
    () => {
      fs.writeFileSync(file, "original");
      const rename = fs.renameSync;
      let attempts = 0;
      vi.spyOn(fs, "renameSync").mockImplementation((...args) => {
        attempts += 1;
        if (attempts < 3) {
          throw Object.assign(new Error("synthetic lock"), { code: "EPERM" });
        }
        return rename(...args);
      });
      rewritePrivateConfigFileSync(file, "replacement");
      expect(attempts).toBe(3);
      expect(fs.readFileSync(file, "utf8")).toBe("replacement");
      expect(fs.readdirSync(root)).toEqual(["config.yaml"]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "restricts the temp file before writing its first credential byte",
    () => {
      fs.writeFileSync(file, "original");
      const write = fs.writeFileSync;
      const modes: number[] = [];
      vi.spyOn(fs, "writeFileSync").mockImplementation((target, ...args) => {
        if (typeof target === "number") {
          modes.push(fs.fstatSync(target).mode & 0o777);
        }
        return write(target, ...args);
      });
      rewritePrivateConfigFileSync(file, "replacement");
      expect(modes).toEqual([0o600]);
    },
  );
});
