/**
 * Example bilingual preset (EN + RU).
 * URLs use a locale prefix: `/en/archive`, `/ru/archive`.
 *
 * Activate from `src/config.ts` by importing this module instead of `./ru`.
 */
import en from '@/config/locales/en';
import ru from '@/config/locales/ru';
import type { LocaleDefinition } from '@/config/types';

export const localeCodes = ['en', 'ru'] as const;

export const localeBundles = { en, ru } as const satisfies Record<
  (typeof localeCodes)[number],
  LocaleDefinition
>;
