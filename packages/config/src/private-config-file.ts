import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { retryWindowsFileSystemOperation } from "@mavis/shared";

/** Config documents and their copies can contain plaintext credentials. */
export const PRIVATE_CONFIG_FILE_MODE = 0o600;

/** Remove non-owner access without changing an owner's read-only policy. */
export function restrictConfigFileSync(filePath: string): void {
  if (process.platform === "win32") return;
  const mode = fs.statSync(filePath).mode;
  // Already-private files may live on read-only mounts or be immutable.
  if ((mode & 0o077) === 0) return;
  fs.chmodSync(filePath, mode & 0o700);
}

/** Restrict access before truncating or writing any secret-bearing content. */
export function writePrivateConfigFileSync(
  filePath: string,
  content: string | Buffer,
  exclusive = false,
): void {
  // Append handles cannot be truncated on Windows. Defer truncation until
  // permissions have been restricted, including for an existing POSIX file.
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    (exclusive ? fs.constants.O_EXCL : 0);
  const fd = fs.openSync(filePath, flags, PRIVATE_CONFIG_FILE_MODE);
  try {
    fs.fchmodSync(fd, PRIVATE_CONFIG_FILE_MODE);
    fs.ftruncateSync(fd, 0);
    fs.writeFileSync(fd, content);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Snapshot an existing private config before a read-path rewrite. Belt and
 * braces for failure classes the crash-consistent rewrite cannot cover alone
 * (disk full between temp write and rename, crash before rename).
 */
export function backupPrivateConfigFileSync(
  filePath: string,
  backupPrefix: string,
): string {
  const backupPath = path.join(
    path.dirname(filePath),
    `${backupPrefix}${Date.now()}.${randomUUID()}`,
  );
  restrictConfigFileSync(filePath);
  writePrivateConfigFileSync(backupPath, fs.readFileSync(filePath), true);
  return backupPath;
}

/**
 * Crash-consistent rewrite of an existing private config document: a
 * same-directory temp file is restricted, written, fsynced, and renamed over
 * the target, so a mid-write failure never truncates the original. The rename
 * is retried against transient Windows file locks (a no-op on POSIX). Errors
 * keep their errno and reach the caller; the temp file is removed on failure.
 */
export function rewritePrivateConfigFileSync(
  filePath: string,
  content: string | Buffer,
): void {
  const parent = path.dirname(filePath);
  const tempPath = path.join(
    parent,
    `.${path.basename(filePath)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
  );
  let published = false;
  try {
    const fd = fs.openSync(tempPath, "wx", PRIVATE_CONFIG_FILE_MODE);
    try {
      fs.fchmodSync(fd, PRIVATE_CONFIG_FILE_MODE);
      fs.writeFileSync(fd, content);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    retryWindowsFileSystemOperation(() => fs.renameSync(tempPath, filePath));
    published = true;
  } finally {
    if (!published) {
      try {
        fs.unlinkSync(tempPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }
}
