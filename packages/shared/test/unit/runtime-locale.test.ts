import { afterEach, describe, expect, it } from 'vitest';

import { resolveProductLocale } from '../../src/runtime-i18n/index.js';

describe('resolveProductLocale', () => {
  afterEach(() => {
    delete process.env.MCODE_LOCALE;
  });

  it('prefers the explicit locale override', () => {
    process.env.MCODE_LOCALE = 'zh-CN';
    expect(resolveProductLocale()).toBe('zh-CN');
  });

  it('ignores a blank override and falls back to the host locale', () => {
    delete process.env.MCODE_LOCALE;
    process.env.MCODE_LOCALE = '   ';
    expect(resolveProductLocale()).toBe(Intl.DateTimeFormat().resolvedOptions().locale);
  });

  it('falls back to the host locale without an override', () => {
    delete process.env.MCODE_LOCALE;
    expect(resolveProductLocale()).toBe(Intl.DateTimeFormat().resolvedOptions().locale);
  });
});
