import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionFromTag } from './lib/cli-release.mjs';
import {
  assertPackagePlatform,
  cliLauncherInvocation,
  failedInstallReport,
  installedPackageRoot,
  npmInstallCommand,
  removeTemporaryDirectoryAfter,
  sqliteProbeCommand,
  writeInstallReport,
} from './lib/cli-release-install.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const version = versionFromTag(process.env.MCODE_RELEASE_TAG);
if (!process.env.MCODE_RELEASE_ARCHIVE) throw new Error('MCODE_RELEASE_ARCHIVE is required.');
assertPackagePlatform(process.platform);
const archive = path.resolve(process.env.MCODE_RELEASE_ARCHIVE);
const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
assert.equal(readFileSync(`${archive}.sha256`, 'utf8'), `${sha256}  ${path.basename(archive)}\n`, 'Release archive checksum mismatch');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const reportDir = process.env.MCODE_VERIFY_REPORT_DIR;
const report = { version, revision, sha256, platform: process.platform, arch: process.arch, node: process.version };
const temporary = mkdtempSync(path.join(tmpdir(), 'mcode-package-install-'));
let failure;
try {
  // No global install or real user profile is modified. Dependencies and the
  // generated npm launcher must resolve from this fresh installation alone.
  const prefix = path.join(temporary, 'install');
  const home = path.join(temporary, 'home');
  mkdirSync(home);
  const env = {
    ...process.env, HOME: home, USERPROFILE: home,
    MINIMAX_DATA_DIR: path.join(home, 'data'), MAVIS_DATA_DIR: path.join(home, 'data'),
    MCODE_DISABLE_TELEMETRY: '1',
  };
  for (const name of Object.keys(env)) {
    if (/^npm_config_/i.test(name)) delete env[name];
  }
  Object.assign(env, {
    npm_config_cache: path.join(temporary, 'npm-cache'),
    npm_config_userconfig: path.join(home, '.npmrc'),
  });
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  const install = npmInstallCommand({
    platform: process.platform,
    execPath: process.execPath,
    npmArgs: [
      'install', '--global', '--prefix', prefix,
      '--registry=https://registry.npmjs.org/', '--include=optional', '--ignore-scripts=false',
      '--allow-scripts=better-sqlite3', '--no-audit', '--no-fund', archive,
    ],
  });
  execFileSync(install.command, install.args,
    { cwd: home, env, stdio: 'inherit', timeout: 300000 });
  const installed = installedPackageRoot(prefix, process.platform);
  const release = JSON.parse(readFileSync(path.join(installed, 'release.json'), 'utf8'));
  assert.equal(release.version, version);
  assert.equal(release.tag, process.env.MCODE_RELEASE_TAG);
  assert.equal(release.revision, revision);
  const launcher = cliLauncherInvocation({ prefix, platform: process.platform });
  const result = execFileSync(launcher.command, launcher.args,
    { cwd: home, env, encoding: 'utf8', timeout: 30000, ...launcher.options });
  assert.equal(result.trim(), version);
  const require = createRequire(path.join(installed, 'package.json'));
  // The probe runs in a child process so better-sqlite3's native module never
  // locks the temporary directory in this process; in-process loading kept
  // Windows cleanup in EPERM until exit.
  const probe = sqliteProbeCommand({ execPath: process.execPath, installed });
  assert.equal(execFileSync(probe.command, probe.args,
    { cwd: probe.options.cwd, env, encoding: 'utf8', timeout: 30000 }).trim(), '42');
  assert.match(execFileSync(require('@vscode/ripgrep').rgPath, ['--version'], { encoding: 'utf8' }), /ripgrep/);
  execFileSync(process.execPath, ['--test', 'test/smoke.test.mjs', 'test/byok.test.mjs'], {
    cwd: root, env: { ...env, MCODE_TEST_CLI: path.join(installed, 'cli.js') }, stdio: 'inherit', timeout: 240000,
  });
  if (reportDir) writeInstallReport(reportDir, { status: 'PASS', ...report });
  console.log(`Verified npm installation of ${path.basename(archive)} (${sha256}).`);
} catch (error) {
  // Supervisors read the report even on failure; the error text identifies
  // the step (checksum, install, launcher, runtime, or smoke) that failed.
  failure = error;
  if (reportDir) writeInstallReport(reportDir, failedInstallReport(report, error));
  throw error;
} finally {
  // A failed cleanup must never replace the step failure it follows; on the
  // success path a leftover directory is itself the failing step.
  await removeTemporaryDirectoryAfter(failure, temporary, {
    reportFailure: (cleanupFailure) => {
      if (reportDir) writeInstallReport(reportDir, failedInstallReport(report, cleanupFailure));
    },
  });
}
