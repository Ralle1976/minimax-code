import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

// Homebrew installs every Node formula into a versioned keg
// (<prefix>/Cellar/<formula>/<version>/...) that `brew upgrade` deletes, while the
// formula-managed <prefix>/opt/<formula> symlink always tracks the installed keg.
// The prefix differs per platform and user (/opt/homebrew, /usr/local,
// /home/linuxbrew/.linuxbrew, ~/.linuxbrew, custom prefixes), so it is derived
// from the Cellar segment instead of being listed.
const HOMEBREW_NODE_KEG_PATH =
  /^(?<prefix>\/.+?)\/Cellar\/(?<formula>node(?:@\d+(?:\.\d+)*)?)\/[^/]+\/(?<tail>.+)$/u;
const HOMEBREW_NODE_OPT_PATH = /^\/.+?\/opt\/node(?:@\d+(?:\.\d+)*)?\/.+$/u;

// mise installs Node versions under <dataDir>/installs/node/<version>/... that
// `mise up` can prune, while <dataDir>/shims/<cmd> (or a major-version symlink
// under installs/node/<major>) stays stable across patch/minor upgrades.
const MISE_NODE_INSTALL_PATH =
  /^(?<dataDir>.+?)[\\/]installs[\\/]node[\\/](?<version>[^\\/]+)[\\/](?<tail>.+)$/u;
const MISE_SHIM_PATH = /[\\/]shims[\\/][^\\/]+$/u;

export function isMiseShimPath(file: string): boolean {
  return MISE_SHIM_PATH.test(file);
}

/**
 * Maps a Node toolchain path (node, npm, ...) to the stable Homebrew
 * `opt/<formula>` path when it lives in, or resolves into, a versioned Cellar
 * keg. Every path that outlives the current process (release launchers and the
 * install receipt) must go through this so that `brew upgrade` cannot strand it.
 *
 * - A live path is replaced only when the opt path resolves to the same file.
 * - A recorded keg path that `brew upgrade` already removed heals to the same
 *   formula's opt path, which is the keg's successor.
 * - Everything else (version managers, managed runtimes, Windows) is unchanged.
 */
export function stableHomebrewNodeToolchainPath(file: string): string {
  // Already the formula-managed path; keep how the caller spelled its prefix.
  if (HOMEBREW_NODE_OPT_PATH.test(file)) return file;
  const target = resolveFile(file);
  if (target === undefined) {
    const candidate = homebrewOptPath(file);
    return candidate && isExecutableFile(candidate) ? candidate : file;
  }
  // Resolve the directory first so npm keeps its command name instead of
  // turning into npm-cli.js; fully resolve only when the command name survives.
  const resolvedDirectory = resolveDirectory(file);
  const sources = [file, resolvedDirectory];
  if (path.basename(target) === path.basename(file)) sources.push(target);
  for (const source of sources) {
    const candidate = source === undefined ? undefined : homebrewOptPath(source, file);
    if (!candidate) continue;
    if (resolveFile(candidate) === target) return candidate;
  }
  return file;
}

/**
 * Maps a mise-managed versioned Node toolchain path (`.../mise/installs/node/<version>/...`)
 * to its stable shim (`<dataDir>/shims/<cmd>`) when present, or a same-major symlink
 * (`<dataDir>/installs/node/<major>/...`). Non-mise paths are returned unchanged.
 */
export function stableMiseNodeToolchainPath(
  file: string,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  if (MISE_SHIM_PATH.test(file)) return file;
  const pathImpl = pathModuleFor(file);
  if (!pathImpl.isAbsolute(file)) return file;

  const target = resolveFile(file);
  const resolvedDirectory = target === undefined ? undefined : resolveDirectory(file, pathImpl);
  const sources = [file, resolvedDirectory];
  if (target !== undefined && pathImpl.basename(target) === pathImpl.basename(file)) {
    sources.push(target);
  }

  for (const source of sources) {
    if (!source) continue;
    const parsed = parseMiseNodeInstall(source, pathImpl, environment);
    if (!parsed) continue;
    const dataDir = lexicalAncestor(file, parsed.dataDir, pathImpl) ?? parsed.dataDir;
    const commandName = pathImpl.basename(file);
    for (const shimCandidate of miseShimCandidates(dataDir, commandName, pathImpl, environment)) {
      if (isExecutableFile(shimCandidate)) return shimCandidate;
    }
    const major = /^v?(\d+)\./u.exec(parsed.version)?.[1];
    if (major && major !== parsed.version) {
      const majorCandidate = pathImpl.join(dataDir, 'installs', 'node', major, parsed.tail);
      if (
        target === undefined
          ? isExecutableFile(majorCandidate)
          : resolveFile(majorCandidate) === target
      ) {
        return majorCandidate;
      }
    }
    break;
  }
  return file;
}

/** Normalizes a Node toolchain path across Homebrew Cellar kegs and mise versioned installs. */
export function stableNodeToolchainPath(
  file: string,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const homebrew = stableHomebrewNodeToolchainPath(file);
  if (homebrew !== file) return homebrew;
  return stableMiseNodeToolchainPath(file, environment);
}

/** The running Node, mapped to its stable Homebrew or mise path when applicable. */
export function stableProcessNodeExecutable(): string {
  return stableNodeToolchainPath(process.execPath);
}

function homebrewOptPath(source: string, original = source): string | undefined {
  const groups = HOMEBREW_NODE_KEG_PATH.exec(source)?.groups;
  if (!groups?.prefix || !groups.formula || !groups.tail) return undefined;
  const prefix = lexicalAncestor(original, groups.prefix, path.posix) ?? groups.prefix;
  return `${prefix}/opt/${groups.formula}/${groups.tail}`;
}

function parseMiseNodeInstall(
  source: string,
  pathImpl: typeof path.posix | typeof path.win32,
  environment: NodeJS.ProcessEnv,
): { readonly dataDir: string; readonly version: string; readonly tail: string } | undefined {
  const groups = MISE_NODE_INSTALL_PATH.exec(source)?.groups;
  if (!groups?.dataDir || !groups.version || !groups.tail) return undefined;
  if (!isMiseDataDir(groups.dataDir, pathImpl, environment)) return undefined;
  return { dataDir: groups.dataDir, version: groups.version, tail: groups.tail };
}

function isMiseDataDir(
  dataDir: string,
  pathImpl: typeof path.posix | typeof path.win32,
  environment: NodeJS.ProcessEnv,
): boolean {
  if (pathImpl.basename(dataDir).toLocaleLowerCase() === 'mise') return true;
  const configuredDataDir = environment.MISE_DATA_DIR?.trim();
  if (configuredDataDir) {
    if (
      configuredDataDir === dataDir ||
      resolveDirectoryPath(configuredDataDir) === dataDir
    ) {
      return true;
    }
  }
  const xdgDataHome = environment.XDG_DATA_HOME?.trim();
  if (xdgDataHome && pathImpl.join(xdgDataHome, 'mise') === dataDir) return true;
  try {
    return statSync(pathImpl.join(dataDir, 'shims')).isDirectory();
  } catch {
    return false;
  }
}

function miseShimCandidates(
  lexicalDataDir: string,
  commandName: string,
  pathImpl: typeof path.posix | typeof path.win32,
  environment: NodeJS.ProcessEnv,
): readonly string[] {
  const candidates = [
    pathImpl.join(lexicalDataDir, 'shims', commandName),
    environment.MISE_DATA_DIR?.trim()
      ? pathImpl.join(environment.MISE_DATA_DIR.trim(), 'shims', commandName)
      : undefined,
    environment.XDG_DATA_HOME?.trim()
      ? pathImpl.join(environment.XDG_DATA_HOME.trim(), 'mise', 'shims', commandName)
      : undefined,
    environment.HOME?.trim()
      ? pathImpl.join(environment.HOME.trim(), '.local', 'share', 'mise', 'shims', commandName)
      : undefined,
    pathImpl === path.win32 && environment.LOCALAPPDATA?.trim()
      ? pathImpl.join(environment.LOCALAPPDATA.trim(), 'mise', 'shims', commandName)
      : undefined,
  ];
  return [...new Set(candidates.filter((candidate): candidate is string => Boolean(candidate)))];
}

function pathModuleFor(file: string): typeof path.posix | typeof path.win32 {
  return /^[A-Za-z]:[\\/]|^\\\\/u.test(file) ? path.win32 : path.posix;
}

// Prefer the caller's spelling of the Homebrew/mise root when it reaches the
// resolved root through a symlinked ancestor (/var -> /private/var on macOS,
// /home -> /var/home on image-based Linux).
function lexicalAncestor(
  file: string,
  resolvedPrefix: string,
  pathImpl: typeof path.posix | typeof path.win32 = path,
): string | undefined {
  for (let current = pathImpl.dirname(file); ; current = pathImpl.dirname(current)) {
    if (current === resolvedPrefix || resolveDirectoryPath(current) === resolvedPrefix) {
      return current;
    }
    if (pathImpl.dirname(current) === current) return undefined;
  }
}

function resolveDirectoryPath(directory: string): string | undefined {
  try {
    return realpathSync(directory);
  } catch {
    return undefined;
  }
}

function resolveFile(file: string): string | undefined {
  try {
    return realpathSync(file);
  } catch {
    return undefined;
  }
}

function resolveDirectory(
  file: string,
  pathImpl: typeof path.posix | typeof path.win32 = path,
): string | undefined {
  try {
    return pathImpl.join(realpathSync(pathImpl.dirname(file)), pathImpl.basename(file));
  } catch {
    return undefined;
  }
}

function isExecutableFile(file: string): boolean {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
