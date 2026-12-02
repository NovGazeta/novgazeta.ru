/**
 * Default single-locale preset (RU).
 * Public URLs omit the language segment: `/archive` instead of `/ru/archive`.
 */
import ru from '@/config/locales/ru';
import type { LocaleDefinition } from '@/config/types';

export const localeCodes = ['ru'] as const;

export const localeBundles = { ru } as const satisfies Record<
  (typeof localeCodes)[number],
  LocaleDefinition
>;
