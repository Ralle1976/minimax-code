import { getRuntimeLocaleLanguage, resolveProductLocale } from '@mavis/shared/runtime-i18n';

import { COMPOSER_COPY, type ComposerCopyKey } from './copy.en.js';
import { ZH_HANS_COMPOSER_COPY } from './copy.zh-Hans.js';

export function composerText(key: ComposerCopyKey, locale = resolveProductLocale()): string {
  return getRuntimeLocaleLanguage(locale) === 'zh'
    ? ZH_HANS_COMPOSER_COPY[key]
    : COMPOSER_COPY[key];
}
