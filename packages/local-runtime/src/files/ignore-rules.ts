import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Name of the ignore file that `@` file mentions honour, at any directory level. */
export const IGNORE_FILE_NAME = '.ignore';

interface IgnoreRule {
  readonly pattern: RegExp;
  readonly negated: boolean;
  readonly directoryOnly: boolean;
}

/**
 * `.ignore` filter for `@` file mention candidates.
 *
 * Patterns follow the gitignore subset users already know: comments, `!` negation,
 * a trailing `/` for directories, and the `*`, `?`, `[...]` and `**` wildcards. A
 * nested `.ignore` overrides the files above it, and an ignored directory hides
 * everything below it — a negation cannot re-enter it, exactly as git refuses to.
 *
 * The workspace's `.gitignore` is not read here: git already applies it when it
 * lists the candidates, so both rule sets simply add up.
 */
export class WorkspaceIgnoreMatcher {
  private readonly rulesByDirectory = new Map<string, IgnoreRule[]>();
  private readonly loads = new Map<string, Promise<void>>();

  constructor(private readonly root: string) {}

  /** Reads `<directory>/.ignore` once. A missing or unreadable file contributes no rules. */
  async load(relativeDirectory: string): Promise<void> {
    const pending = this.loads.get(relativeDirectory);
    if (pending) return await pending;
    const load = this.read(relativeDirectory);
    this.loads.set(relativeDirectory, load);
    await load;
  }

  /** True when an `.ignore` file hides `relativePath` (POSIX separators, relative to the root). */
  async isIgnored(relativePath: string, isDirectory = false): Promise<boolean> {
    const segments = relativePath.split('/').filter(Boolean);
    if (segments.length === 0) return false;
    // A directory's rules apply to the entries inside it, so every ancestor is
    // judged by the `.ignore` files above it before its own contents count.
    for (let depth = 0; depth < segments.length - 1; depth += 1) {
      await this.load(segments.slice(0, depth).join('/'));
      if (this.decide(segments.slice(0, depth + 1).join('/'), true)) return true;
    }
    await this.load(segments.slice(0, -1).join('/'));
    return this.decide(relativePath, isDirectory);
  }

  private async read(relativeDirectory: string): Promise<void> {
    const file = join(this.root, ...relativeDirectory.split('/').filter(Boolean), IGNORE_FILE_NAME);
    let content: string;
    try {
      content = await readFile(file, 'utf8');
    } catch {
      return;
    }
    const rules = content
      .split(/\r?\n/)
      .map(compileRule)
      .filter((rule): rule is IgnoreRule => rule !== undefined);
    if (rules.length > 0) this.rulesByDirectory.set(relativeDirectory, rules);
  }

  /** Last matching rule wins, with deeper directories overriding the ones above them. */
  private decide(relativePath: string, isDirectory: boolean): boolean {
    let ignored = false;
    for (const directory of ancestorDirectories(relativePath)) {
      const rules = this.rulesByDirectory.get(directory);
      if (!rules) continue;
      const local = relativePath.slice(directory.length === 0 ? 0 : directory.length + 1);
      for (const rule of rules) {
        if (rule.directoryOnly && !isDirectory) continue;
        if (rule.pattern.test(local)) ignored = !rule.negated;
      }
    }
    return ignored;
  }
}

/** Directories whose `.ignore` files judge a path: the root down to its parent. */
function ancestorDirectories(relativePath: string): string[] {
  const directories = [''];
  for (let index = 0; index < relativePath.length; index += 1) {
    if (relativePath[index] === '/') directories.push(relativePath.slice(0, index));
  }
  return directories;
}

function compileRule(line: string): IgnoreRule | undefined {
  const trimmed = trimTrailingSpaces(line);
  if (!trimmed.trim() || trimmed.startsWith('#')) return undefined;

  let body = trimmed;
  let negated = false;
  if (body.startsWith('!')) {
    negated = true;
    body = body.slice(1);
  } else if (body.startsWith('\\') && (body[1] === '!' || body[1] === '#')) {
    body = body.slice(1);
  }
  if (!body) return undefined;

  let directoryOnly = false;
  if (body.endsWith('/')) {
    directoryOnly = true;
    body = body.slice(0, -1);
  }
  if (!body) return undefined;

  // A pattern without a slash may match at any level below the `.ignore` file;
  // one that carries a slash is anchored to that file's directory.
  const anchored = body.includes('/');
  if (body.startsWith('/')) body = body.slice(1);
  if (!body) return undefined;

  try {
    const source = anchored ? globSource(body) : `(?:[^/]*/)*${globSource(body)}`;
    return { pattern: new RegExp(`^${source}$`), negated, directoryOnly };
  } catch {
    // A malformed pattern must not break file search; it simply matches nothing.
    return undefined;
  }
}

function globSource(pattern: string): string {
  let source = '';
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index]!;
    if (char === '\\') {
      const next = pattern[index + 1];
      source += next === undefined ? '\\\\' : escapeRegExp(next);
      index += next === undefined ? 1 : 2;
      continue;
    }
    if (pattern.startsWith('/**/', index)) {
      source += '/(?:[^/]*/)*';
      index += 4;
      continue;
    }
    if (pattern.startsWith('/**', index) && index + 3 === pattern.length) {
      source += '/.*';
      index += 3;
      continue;
    }
    if (pattern.startsWith('**/', index)) {
      source += '(?:[^/]*/)*';
      index += 3;
      continue;
    }
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        source += '.*';
        index += 2;
        continue;
      }
      source += '[^/]*';
      index += 1;
      continue;
    }
    if (char === '?') {
      source += '[^/]';
      index += 1;
      continue;
    }
    if (char === '[') {
      const closing = classEnd(pattern, index);
      if (closing > index) {
        const body = pattern.slice(index + 1, closing);
        source += `[${body.startsWith('!') ? `^${body.slice(1)}` : body}]`;
        index = closing + 1;
        continue;
      }
      source += '\\[';
      index += 1;
      continue;
    }
    source += escapeRegExp(char);
    index += 1;
  }
  return source;
}

function classEnd(pattern: string, start: number): number {
  let index = start + 1;
  if (pattern[index] === '!' || pattern[index] === '^') index += 1;
  if (pattern[index] === ']') index += 1;
  return pattern.indexOf(']', index);
}

function trimTrailingSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t') && !isEscaped(line, end - 1)) {
    end -= 1;
  }
  return line.slice(0, end);
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
