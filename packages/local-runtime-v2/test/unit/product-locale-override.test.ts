import { afterEach, describe, expect, it } from 'vitest';

import { defaultLocale } from '../../src/service/agent/builtin/definitions.js';
import { resolveLocale } from '../../src/service/agent/domain/validation.js';
import { resolveArchiveTitleLocale } from '../../src/service/session-system/sessions/root/archived-root-title.js';
import { resolveRuntimeLocale } from '../../src/service/turn-system/agent-host/preparation/static-prompt-reader.js';

const RESOLVERS = {
  defaultLocale,
  resolveLocale,
  resolveArchiveTitleLocale,
  resolveRuntimeLocale,
};

describe('product locale override', () => {
  afterEach(() => {
    delete process.env.MCODE_LOCALE;
    delete process.env.MAVIS_ELECTRON_LOCALE;
  });

  for (const [name, resolve] of Object.entries(RESOLVERS)) {
    it(`${name} prefers the product override over the shell locale`, () => {
      process.env.MCODE_LOCALE = 'zh-CN';
      process.env.MAVIS_ELECTRON_LOCALE = 'en';
      expect(resolve()).toBe('zh-CN');
    });
  }

  it('keeps the shell locale when no product override is set', () => {
    delete process.env.MCODE_LOCALE;
    process.env.MAVIS_ELECTRON_LOCALE = 'zh';
    expect(resolveLocale()).toBe('zh');
    expect(resolveArchiveTitleLocale()).toBe('zh');
    expect(resolveRuntimeLocale()).toBe('zh');
  });
});
