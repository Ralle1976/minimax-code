import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { searchFiles } from '../../src/files/api.js';

let fixture: string;

beforeEach(async () => {
  fixture = await realpath(await mkdtemp(path.join(tmpdir(), 'mcode-mention-ignore-')));
});

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true });
});

async function write(workspace: string, file: string, content = ''): Promise<void> {
  const target = path.join(workspace, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

function git(workspace: string, ...args: string[]): void {
  execFileSync('git', args, { cwd: workspace, encoding: 'utf8' });
}

async function mentionCandidates(workspace: string): Promise<string[]> {
  return await candidatesFor(workspace, 'mention');
}

async function candidatesFor(workspace: string, query: string): Promise<string[]> {
  const matches = await searchFiles(workspace, query, 100);
  return [...matches].sort();
}

describe('@ file mention candidates with .ignore', () => {
  it('hides files, directories and the .ignore file itself in a git workspace', async () => {
    const workspace = path.join(fixture, 'git-ignored');
    await mkdir(workspace, { recursive: true });
    git(workspace, 'init', '-q');
    await write(workspace, '.ignore', 'nested-repo/\nscratch/\n*.tmp\n');
    await write(workspace, 'mention-keep.txt');
    await write(workspace, 'mention-draft.tmp');
    await write(workspace, 'scratch/mention-scratch.txt');
    await write(workspace, 'nested-repo/mention-inner.txt');
    git(workspace, 'add', '-A');

    const candidates = await mentionCandidates(workspace);

    expect(candidates).toContain('mention-keep.txt');
    expect(candidates).not.toContain('mention-draft.tmp');
    expect(candidates).not.toContain('scratch/mention-scratch.txt');
    expect(candidates).not.toContain('nested-repo/mention-inner.txt');
    expect(await candidatesFor(workspace, 'ignore')).toEqual([]);
  });

  it('merges .gitignore and .ignore without resurrecting git-ignored files', async () => {
    const workspace = path.join(fixture, 'git-merged');
    await mkdir(workspace, { recursive: true });
    git(workspace, 'init', '-q');
    await write(workspace, '.gitignore', 'build-output/\n');
    await write(workspace, '.ignore', 'scratch/\n!build-output/mention-generated.txt\n');
    await write(workspace, 'mention-keep.txt');
    await write(workspace, 'scratch/mention-scratch.txt');
    await write(workspace, 'build-output/mention-generated.txt');

    const candidates = await mentionCandidates(workspace);

    expect(candidates).toContain('mention-keep.txt');
    expect(candidates).not.toContain('scratch/mention-scratch.txt');
    expect(candidates).not.toContain('build-output/mention-generated.txt');
    expect(await candidatesFor(workspace, 'ignore')).toEqual(['.gitignore']);
  });

  it('applies root and nested .ignore files with negation in a non-git workspace', async () => {
    const workspace = path.join(fixture, 'plain-nested');
    await mkdir(workspace, { recursive: true });
    expect(() => git(workspace, 'rev-parse', '--show-toplevel')).toThrow();
    await write(workspace, '.ignore', 'scratch/\n*.log\nmention-draft-*.md\n');
    await write(workspace, 'docs/.ignore', '!mention-draft-keep.md\n');
    await write(workspace, 'mention-keep.txt');
    await write(workspace, 'mention-debug.log');
    await write(workspace, 'mention-draft-root.md');
    await write(workspace, 'scratch/mention-scratch.txt');
    await write(workspace, 'docs/mention-published.md');
    await write(workspace, 'docs/mention-draft-skip.md');
    await write(workspace, 'docs/mention-draft-keep.md');

    const candidates = await mentionCandidates(workspace);

    expect(candidates).toContain('mention-keep.txt');
    expect(candidates).toContain('docs/mention-published.md');
    expect(candidates).toContain('docs/mention-draft-keep.md');
    expect(candidates).not.toContain('mention-debug.log');
    expect(candidates).not.toContain('mention-draft-root.md');
    expect(candidates).not.toContain('docs/mention-draft-skip.md');
    expect(candidates).not.toContain('scratch/mention-scratch.txt');
    expect(await candidatesFor(workspace, 'ignore')).toEqual([]);
  });

  it('keeps every candidate when the workspace has no .ignore file', async () => {
    const plain = path.join(fixture, 'plain-without');
    await mkdir(plain, { recursive: true });
    await write(plain, 'mention-keep.txt');
    await write(plain, 'scratch/mention-scratch.txt');

    const repo = path.join(fixture, 'git-without');
    await mkdir(repo, { recursive: true });
    git(repo, 'init', '-q');
    await write(repo, 'mention-keep.txt');
    await write(repo, 'scratch/mention-scratch.txt');

    expect(await mentionCandidates(plain)).toEqual([
      'mention-keep.txt',
      'scratch/mention-scratch.txt',
    ]);
    expect(await mentionCandidates(repo)).toEqual([
      'mention-keep.txt',
      'scratch/mention-scratch.txt',
    ]);
  });
});
