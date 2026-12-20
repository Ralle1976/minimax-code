import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Platform guard for `verify-cli-release.mjs`. Windows joins the Linux/macOS
// matrix; other hosts still stop before touching an installation.
export const packagePlatforms = ['linux', 'darwin', 'win32'];

export function assertPackagePlatform(platform) {
  if (!packagePlatforms.includes(platform)) {
    throw new Error('Package validation currently supports Linux, macOS, and Windows.');
  }
}

/**
 * npm's own JS entry next to the running Node binary. On Windows the global
 * `npm` command is an npm.cmd shim, which Node refuses to spawn without a
 * shell; launching the JS entry with the current Node binary keeps the
 * installation deterministic (Blueprint section 1.6).
 */
export function npmCliEntryPath({ execPath, exists = existsSync }) {
  const candidates = [];
  for (const nodeDir of new Set([
    tryRealpathDir(execPath),
    path.dirname(execPath),
  ])) {
    candidates.push(path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  }
  const entry = candidates.find((candidate) => exists(candidate));
  if (!entry) {
    throw new Error(
      `Cannot locate npm's JavaScript entry; expected one of: ${candidates.join(', ')}`,
    );
  }
  return entry;
}

function tryRealpathDir(execPath) {
  try {
    return path.dirname(realpathSync(execPath));
  } catch {
    return path.dirname(execPath);
  }
}

export function npmInstallCommand({ platform, execPath, npmArgs, exists = existsSync }) {
  if (platform !== 'win32') return { command: 'npm', args: npmArgs };
  return {
    command: execPath,
    args: [npmCliEntryPath({ execPath, exists }), ...npmArgs],
  };
}

/** Layout difference between POSIX (`<prefix>/lib/node_modules`) and Windows. */
export function installedPackageRoot(prefix, platform) {
  if (platform === 'win32') return path.join(prefix, 'node_modules', '@minimax-ai/code');
  return path.join(prefix, 'lib', 'node_modules', '@minimax-ai/code');
}

/**
 * Launcher invocation for the npm-generated `mcode` shim. Windows resolves
 * shims through the npm.cmd template in the prefix root; the double outer
 * quotes are the `cmd /d /s /c` contract for paths that may contain spaces.
 */
export function cliLauncherInvocation({ prefix, platform }) {
  if (platform !== 'win32') {
    return { command: path.join(prefix, 'bin', 'mcode'), args: ['--version'] };
  }
  const launcher = path.join(prefix, 'mcode.cmd');
  return {
    command: 'cmd.exe',
    args: ['/d', '/s', '/c', `""${launcher}" --version"`],
    options: { windowsVerbatimArguments: true },
  };
}

export function failedInstallReport(payload, error) {
  const { status: _status, ...rest } = payload;
  return {
    status: 'FAIL',
    error: error instanceof Error ? error.message : String(error),
    ...rest,
  };
}

export function writeInstallReport(reportDir, payload) {
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(
    path.join(reportDir, 'package-install.json'),
    JSON.stringify(payload, null, 2) + '\n',
  );
}

const transientRemovalCodes = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES']);

// Windows keeps directories briefly locked by antivirus, search indexing, and
// still-exiting child processes, so a deletion may need a few attempts. The
// fs-level retries handle short handle windows before the attempt loop runs.
export async function removeTemporaryDirectory(
  directory,
  { attempts = 8, delayMs = 250, rm = rmSync, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {},
) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
      return;
    } catch (error) {
      if (!transientRemovalCodes.has(error.code) || attempt === attempts) throw error;
    }
    await sleep(delayMs);
  }
}

/**
 * Loading better-sqlite3 in this process would keep its native module locked
 * on Windows until exit, so the installation probe runs in a child process and
 * the temporary directory can be removed immediately afterwards.
 */
export function sqliteProbeCommand({ execPath, installed }) {
  return {
    command: execPath,
    args: [
      '-e',
      "const db = new (require('better-sqlite3'))(':memory:'); " +
      "process.stdout.write(String(db.prepare('select 42 as value').get().value)); " +
      'db.close();',
    ],
    options: { cwd: installed },
  };
}

/**
 * Cleanup runs after every step. A cleanup failure that follows a step failure
 * is lock contention noise and must never replace the original error; after a
 * successful run a leftover directory is a real failure, reported as one.
 */
export async function removeTemporaryDirectoryAfter(
  failure,
  directory,
  { remove = removeTemporaryDirectory, warn = (message) => console.warn(message), reportFailure } = {},
) {
  try {
    await remove(directory);
  } catch (error) {
    if (failure) {
      warn(`Temporary directory cleanup failed: ${error.message}`);
      return;
    }
    const cleanupFailure = new Error(`Temporary directory cleanup failed: ${error.message}`);
    reportFailure?.(cleanupFailure);
    throw cleanupFailure;
  }
}
