import { resolveR2Url } from '@/lib/r2';

export interface ParsedAuthorEntry {
  name: string;
  role?: string;
}

const SINGLE_GIVEN_NAME_RE = /^[А-ЯЁA-Z][а-яёa-z-]+$/;
const SINGLE_SURNAME_IN_PARENS_RE = /^[А-ЯЁA-Z][а-яёa-z-]+$/;

export function splitDelimitedField(rawValue: unknown): string[] {
  if (typeof rawValue !== 'string') return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of rawValue.split(/[,;|\n]+/)) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

export function splitAuthorsWithRoles(rawValue: unknown): ParsedAuthorEntry[] {
  if (typeof rawValue !== 'string') return [];

  const text = rawValue.trim();
  if (!text) return [];

  const entries: string[] = [];
  let current = '';
  let parenDepth = 0;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (ch === '(') {
      parenDepth++;
      current += ch;
      i++;
      continue;
    }

    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
      i++;

      const rest = text.slice(i);
      const afterParenMatch = rest.match(/^\s*[,;\n]+\s*/);
      if (parenDepth === 0 && afterParenMatch) {
        const cleaned = current.trim();
        if (cleaned) entries.push(cleaned);
        current = '';
        i += afterParenMatch[0].length;
      }
      continue;
    }

    if (parenDepth === 0 && (ch === ',' || ch === ';' || ch === '\n')) {
      const cleaned = current.trim();
      if (cleaned) entries.push(cleaned);
      current = '';
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  const tail = current.trim();
  if (tail) entries.push(tail);

  const seen = new Set<string>();
  const result: ParsedAuthorEntry[] = [];

  for (const entry of entries) {
    const parenMatch = entry.match(/^([^(]+?)\s*\(([^()]*)\)\s*$/);
    const rawName = parenMatch ? parenMatch[1].trim() : entry.trim();
    const insideParens = parenMatch ? parenMatch[2].trim() : '';

    if (!rawName) continue;

    let name = rawName;
    let role: string | undefined;

    if (insideParens) {
      if (SINGLE_GIVEN_NAME_RE.test(rawName) && SINGLE_SURNAME_IN_PARENS_RE.test(insideParens)) {
        name = `${rawName} ${insideParens}`;
        role = undefined;
      } else {
        role = insideParens;
      }
    }

    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ name, role });
    }
  }

  return result;
}

export function normalizeAssetHref(rawHref: unknown): string | undefined {
  if (typeof rawHref !== 'string') return undefined;
  const trimmed = rawHref.trim().replace(/\\/g, '/');
  if (!trimmed) return undefined;

  if (/^(https?:\/\/|data:|blob:)/i.test(trimmed)) {
    return trimmed;
  }

  const withoutDotSlash = trimmed.replace(/^\.\//, '');
  const assetMatch = withoutDotSlash.match(/(?:^|\/)(_assets\/.+)$/);
  const r2Key = assetMatch ? assetMatch[1] : withoutDotSlash.replace(/^\/+/, '');

  return resolveR2Url(r2Key) || `/${r2Key}`;
}
