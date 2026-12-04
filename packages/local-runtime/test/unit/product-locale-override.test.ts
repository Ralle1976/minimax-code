import { afterEach, describe, expect, it } from 'vitest';

import { resolveLocalRuntimeLocale } from '../../src/runtime/locale.js';

describe('resolveLocalRuntimeLocale', () => {
  afterEach(() => {
    delete process.env.MCODE_LOCALE;
    delete process.env.MAVIS_ELECTRON_LOCALE;
  });

  it('prefers the product override over the shell locale', () => {
    process.env.MCODE_LOCALE = 'zh-CN';
    process.env.MAVIS_ELECTRON_LOCALE = 'en';
    expect(resolveLocalRuntimeLocale()).toBe('zh-CN');
  });

  it('falls back to the shell locale without a product override', () => {
    delete process.env.MCODE_LOCALE;
    process.env.MAVIS_ELECTRON_LOCALE = 'zh';
    expect(resolveLocalRuntimeLocale()).toBe('zh');
  });
});
