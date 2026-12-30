import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  stableHomebrewNodeToolchainPath,
  stableMiseNodeToolchainPath,
  stableNodeToolchainPath,
} from '../../src/update/homebrew-node-path.js';

type MockFsState = {
  files: Set<string>;
  dirs: Set<string>;
  realpaths: Map<string, string>;
};

let mockFs: MockFsState | null = null;

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    realpathSync: (target: Parameters<typeof actual.realpathSync>[0]) => {
      if (!mockFs) return actual.realpathSync(target);
      const key = String(target);
      const resolved = mockFs.realpaths.get(key);
      if (resolved) return resolved;
      if (mockFs.files.has(key) || mockFs.dirs.has(key)) return key;
      throw Object.assign(new Error(`ENOENT: ${key}`), { code: 'ENOENT' });
    },
    statSync: (target: Parameters<typeof actual.statSync>[0]) => {
      if (!mockFs) return actual.statSync(target);
      const key = String(target);
      if (mockFs.files.has(key)) {
        return { isFile: () => true, isDirectory: () => false } as ReturnType<typeof actual.statSync>;
      }
      if (mockFs.dirs.has(key)) {
        return { isFile: () => false, isDirectory: () => true } as ReturnType<typeof actual.statSync>;
      }
      throw Object.assign(new Error(`ENOENT: ${key}`), { code: 'ENOENT' });
    },
    accessSync: (target: Parameters<typeof actual.accessSync>[0], mode?: number) => {
      if (!mockFs) return actual.accessSync(target, mode);
      const key = String(target);
      if (!mockFs.files.has(key) && !mockFs.dirs.has(key)) {
        throw Object.assign(new Error(`ENOENT: ${key}`), { code: 'ENOENT' });
      }
    },
  };
});

const roots: string[] = [];
afterEach(() => {
  mockFs = null;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function createBrew(prefixParts: readonly string[], formula: string, version: string) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mcode-brew-path-')));
  roots.push(root);
  const prefix = path.join(root, ...prefixParts);
  const keg = path.join(prefix, 'Cellar', formula, version);
  const npmCli = path.join(keg, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  mkdirSync(path.join(keg, 'bin'), { recursive: true });
  mkdirSync(path.dirname(npmCli), { recursive: true });
  writeFileSync(path.join(keg, 'bin', 'node'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(npmCli, '#!/usr/bin/env node\n', { mode: 0o755 });
  symlinkSync('../lib/node_modules/npm/bin/npm-cli.js', path.join(keg, 'bin', 'npm'));
  mkdirSync(path.join(prefix, 'opt'), { recursive: true });
  symlinkSync(path.join('..', 'Cellar', formula, version), path.join(prefix, 'opt', formula));
  return { root, prefix, keg, opt: path.join(prefix, 'opt', formula) };
}

describe('stable Homebrew Node toolchain paths', () => {
  it('maps a live Linuxbrew keg-only node and npm to the formula opt path', () => {
    const brew = createBrew(['home', 'linuxbrew', '.linuxbrew'], 'node@24', '24.21.0_2');
    expect(stableHomebrewNodeToolchainPath(path.join(brew.keg, 'bin', 'node'))).toBe(
      path.join(brew.opt, 'bin', 'node'),
    );
    // npm keeps its command name instead of becoming npm-cli.js.
    expect(stableHomebrewNodeToolchainPath(path.join(brew.keg, 'bin', 'npm'))).toBe(
      path.join(brew.opt, 'bin', 'npm'),
    );
    expect(stableHomebrewNodeToolchainPath(path.join(brew.opt, 'bin', 'node'))).toBe(
      path.join(brew.opt, 'bin', 'node'),
    );
  });

  it('maps a linked bin/node under any Homebrew prefix to the formula opt path', () => {
    const brew = createBrew(['custom-brew'], 'node', '26.7.0');
    mkdirSync(path.join(brew.prefix, 'bin'));
    symlinkSync('../Cellar/node/26.7.0/bin/node', path.join(brew.prefix, 'bin', 'node'));
    symlinkSync('../Cellar/node/26.7.0/bin/npm', path.join(brew.prefix, 'bin', 'npm'));
    expect(stableHomebrewNodeToolchainPath(path.join(brew.prefix, 'bin', 'node'))).toBe(
      path.join(brew.opt, 'bin', 'node'),
    );
    // Linked npm resolves to npm-cli.js; keep the stable command instead of rewriting it.
    expect(stableHomebrewNodeToolchainPath(path.join(brew.prefix, 'bin', 'npm'))).toBe(
      path.join(brew.prefix, 'bin', 'npm'),
    );
  });

  it('heals a keg removed by brew upgrade to the same formula opt path only', () => {
    const brew = createBrew(['home', 'linuxbrew', '.linuxbrew'], 'node@24', '24.21.0_3');
    const removedKeg = path.join(brew.prefix, 'Cellar', 'node@24', '24.21.0_2');
    expect(stableHomebrewNodeToolchainPath(path.join(removedKeg, 'bin', 'node'))).toBe(
      path.join(brew.opt, 'bin', 'node'),
    );
    expect(stableHomebrewNodeToolchainPath(path.join(removedKeg, 'bin', 'npm'))).toBe(
      path.join(brew.opt, 'bin', 'npm'),
    );
    const otherFormula = path.join(brew.prefix, 'Cellar', 'node@22', '22.19.0', 'bin', 'node');
    expect(stableHomebrewNodeToolchainPath(otherFormula)).toBe(otherFormula);
  });

  it('leaves version-manager and managed runtimes unchanged', () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mcode-brew-path-')));
    roots.push(root);
    const nvmNode = path.join(root, '.nvm', 'versions', 'node', 'v24.21.0', 'bin', 'node');
    mkdirSync(path.dirname(nvmNode), { recursive: true });
    writeFileSync(nvmNode, '#!/bin/sh\n', { mode: 0o755 });
    expect(stableHomebrewNodeToolchainPath(nvmNode)).toBe(nvmNode);
    expect(stableHomebrewNodeToolchainPath('C:\\Program Files\\nodejs\\node.exe')).toBe(
      'C:\\Program Files\\nodejs\\node.exe',
    );
  });
});

describe('stable mise Node toolchain paths', () => {
  it('maps versioned mise node and npm installs to stable shims when present', () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mcode-mise-path-')));
    roots.push(root);
    const miseData = path.join(root, '.local', 'share', 'mise');
    const versionBin = path.join(miseData, 'installs', 'node', '26.13.1', 'bin');
    const shimsDir = path.join(miseData, 'shims');
    mkdirSync(versionBin, { recursive: true });
    mkdirSync(shimsDir, { recursive: true });
    const versionNode = path.join(versionBin, 'node');
    const versionNpm = path.join(versionBin, 'npm');
    const shimNode = path.join(shimsDir, 'node');
    const shimNpm = path.join(shimsDir, 'npm');
    writeFileSync(versionNode, '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(versionNpm, '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(shimNode, 'shim-binary', { mode: 0o755 });
    writeFileSync(shimNpm, 'shim-binary', { mode: 0o755 });

    expect(stableMiseNodeToolchainPath(versionNode, {})).toBe(shimNode);
    expect(stableMiseNodeToolchainPath(versionNpm, {})).toBe(shimNpm);
    expect(stableNodeToolchainPath(versionNode, {})).toBe(shimNode);
    expect(stableMiseNodeToolchainPath(shimNode, {})).toBe(shimNode);

    // After `mise up` prunes 26.13.1, the recorded path still heals to the shim.
    rmSync(path.join(miseData, 'installs', 'node', '26.13.1'), { recursive: true, force: true });
    expect(stableMiseNodeToolchainPath(versionNode, {})).toBe(shimNode);
  });

  it('prefers MISE_DATA_DIR shims and supports Windows mise layouts', () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mcode-mise-custom-')));
    roots.push(root);
    const customData = path.join(root, 'custom-toolchain-data');
    const versionExe = path.join(customData, 'installs', 'node', '26.13.1', 'node.exe');
    const shimExe = path.join(customData, 'shims', 'node.exe');
    mkdirSync(path.dirname(versionExe), { recursive: true });
    mkdirSync(path.dirname(shimExe), { recursive: true });
    writeFileSync(versionExe, '');
    // POSIX requires the exec bit; Windows treats every file as executable.
    writeFileSync(shimExe, '', { mode: 0o755 });

    expect(stableMiseNodeToolchainPath(versionExe, { MISE_DATA_DIR: customData })).toBe(shimExe);
  });

  it('heals via a major-version symlink when shims are absent', () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mcode-mise-major-')));
    roots.push(root);
    const miseData = path.join(root, '.local', 'share', 'mise');
    const nodeRoot = path.join(miseData, 'installs', 'node');
    const v2613 = path.join(nodeRoot, '26.13.1', 'bin');
    mkdirSync(v2613, { recursive: true });
    const versionNode = path.join(v2613, 'node');
    writeFileSync(versionNode, '#!/bin/sh\n', { mode: 0o755 });

    let symlinkCreated = false;
    try {
      symlinkSync('26.13.1', path.join(nodeRoot, '26'));
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode blocks symlinkSync; cover unprivileged paths below.
    }
    if (symlinkCreated) {
      expect(stableMiseNodeToolchainPath(versionNode, {})).toBe(
        path.join(nodeRoot, '26', 'bin', 'node'),
      );
      const v2614 = path.join(nodeRoot, '26.14.0', 'bin');
      mkdirSync(v2614, { recursive: true });
      writeFileSync(path.join(v2614, 'node'), '#!/bin/sh\n', { mode: 0o755 });
      rmSync(path.join(nodeRoot, '26'));
      symlinkSync('26.14.0', path.join(nodeRoot, '26'));
      rmSync(path.join(nodeRoot, '26.13.1'), { recursive: true, force: true });
      expect(stableMiseNodeToolchainPath(versionNode, {})).toBe(
        path.join(nodeRoot, '26', 'bin', 'node'),
      );
    }
  });

  it('leaves mise paths without shims or major symlinks and non-mise paths unchanged', () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mcode-mise-none-')));
    roots.push(root);
    const versionNode = path.join(root, '.local', 'share', 'mise', 'installs', 'node', '26.13.1', 'bin', 'node');
    mkdirSync(path.dirname(versionNode), { recursive: true });
    writeFileSync(versionNode, '#!/bin/sh\n', { mode: 0o755 });
    expect(stableMiseNodeToolchainPath(versionNode, {})).toBe(versionNode);

    const nvmNode = path.join(root, '.nvm', 'versions', 'node', 'v24.21.0', 'bin', 'node');
    mkdirSync(path.dirname(nvmNode), { recursive: true });
    writeFileSync(nvmNode, '#!/bin/sh\n', { mode: 0o755 });
    expect(stableNodeToolchainPath(nvmNode, {})).toBe(nvmNode);
  });

  it('normalizes POSIX mise versioned paths to shims or major symlinks (mocked fs)', () => {
    const versionNode = '/home/alice/.local/share/mise/installs/node/26.13.1/bin/node';
    const versionNpm = '/home/alice/.local/share/mise/installs/node/26.13.1/bin/npm';
    const shimNode = '/home/alice/.local/share/mise/shims/node';
    const shimNpm = '/home/alice/.local/share/mise/shims/npm';
    const majorNode = '/home/alice/.local/share/mise/installs/node/26/bin/node';
    const newNode = '/home/alice/.local/share/mise/installs/node/26.14.0/bin/node';

    mockFs = {
      files: new Set([versionNode, versionNpm, shimNode, shimNpm]),
      dirs: new Set(['/home/alice/.local/share/mise', '/home/alice/.local/share/mise/shims']),
      realpaths: new Map([
        [shimNode, '/usr/bin/mise'],
        [shimNpm, '/usr/bin/mise'],
      ]),
    };
    expect(stableMiseNodeToolchainPath(versionNode, { HOME: '/home/alice' })).toBe(shimNode);
    expect(stableMiseNodeToolchainPath(versionNpm, { HOME: '/home/alice' })).toBe(shimNpm);

    // Without shims, heals live and pruned installs through the major symlink.
    mockFs = {
      files: new Set([versionNode, majorNode]),
      dirs: new Set(['/home/alice/.local/share/mise']),
      realpaths: new Map([
        [majorNode, versionNode],
        ['/home/alice/.local/share/mise/installs/node/26/bin', '/home/alice/.local/share/mise/installs/node/26.13.1/bin'],
      ]),
    };
    expect(stableMiseNodeToolchainPath(versionNode, { HOME: '/home/alice' })).toBe(majorNode);

    mockFs = {
      files: new Set([newNode, majorNode]),
      dirs: new Set(['/home/alice/.local/share/mise']),
      realpaths: new Map([[majorNode, newNode]]),
    };
    expect(stableMiseNodeToolchainPath(versionNode, { HOME: '/home/alice' })).toBe(majorNode);
  });
});
