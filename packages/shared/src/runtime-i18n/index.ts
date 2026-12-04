import {
  EN_RUNTIME_TRANSLATIONS,
  type RuntimeTranslationKey,
  type RuntimeTranslations,
} from './en.js';
import { ZH_HANS_RUNTIME_TRANSLATIONS } from './zh-Hans.js';

type RuntimeLocale = 'en' | 'zh-Hans';

const DEFAULT_RUNTIME_LOCALE: RuntimeLocale = 'en';

const RUNTIME_TRANSLATIONS: Readonly<Record<RuntimeLocale, RuntimeTranslations>> = {
  en: EN_RUNTIME_TRANSLATIONS,
  'zh-Hans': ZH_HANS_RUNTIME_TRANSLATIONS,
};

/**
 * Explicit product-level locale override, if the host set one.
 *
 * Subsystems compose this ahead of their host-locale chain so one process
 * never renders two languages at once; it wins over shell-provided locales
 * because it names the language the whole process should speak.
 */
export function getProductLocaleOverride(): string | undefined {
  const override = process.env.MCODE_LOCALE?.trim();
  return override || undefined;
}

/**
 * Locale the product renders in for this run.
 *
 * `MCODE_LOCALE` overrides the host locale so deterministic runs keep one
 * language: POSIX locale variables do not change the ICU default locale on
 * Windows, where Node derives it from the operating system instead.
 */
export function resolveProductLocale(): string {
  const override = getProductLocaleOverride();
  if (override) return override;
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || DEFAULT_RUNTIME_LOCALE;
  } catch {
    return DEFAULT_RUNTIME_LOCALE;
  }
}

/** Extract the canonical language subtag from a BCP 47 locale. */
export function getRuntimeLocaleLanguage(locale?: string | null): string {
  const candidate = locale?.trim().replace(/_/gu, '-');
  if (!candidate) return DEFAULT_RUNTIME_LOCALE;

  try {
    return new Intl.Locale(candidate).language.toLowerCase();
  } catch {
    return candidate.split('-')[0]?.toLowerCase() || DEFAULT_RUNTIME_LOCALE;
  }
}

function resolveRuntimeLocale(locale?: string | null): RuntimeLocale {
  return getRuntimeLocaleLanguage(locale) === 'zh' ? 'zh-Hans' : DEFAULT_RUNTIME_LOCALE;
}

export function translateRuntimeText(
  locale: string | null | undefined,
  key: RuntimeTranslationKey,
): string {
  return RUNTIME_TRANSLATIONS[resolveRuntimeLocale(locale)][key];
}

export type { RuntimeTranslationKey } from './en.js';
