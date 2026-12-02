/**
 * Unambiguous transliteration table (Cyrillic + specials → Latin).
 * Ordered so greedy longest-token matching can reverse Latin sequences in fromSlug.
 */
const CYR_TO_LAT: Record<string, string> = {
  // Three-letter mappings
  '№': 'xno',
  //',': 'xzp',
  //'.': 'xtk',
  //'«': 'xlk',
  //'»': 'xrk',
  щ: 'shh',

  // Two-letter mappings
  ё: 'jo',
  ж: 'zh',
  х: 'kh',
  ц: 'cz',
  ч: 'ch',
  ш: 'sh',
  ъ: 'xx',
  ы: 'y',
  ь: 'x',
  э: 'eh',
  ю: 'ju',
  я: 'ja',

  // Single-letter mappings
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  з: 'z',
  и: 'i',
  й: 'j',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
};

const LAT_TO_CYR: Record<string, string> = {};
for (const [cyr, lat] of Object.entries(CYR_TO_LAT)) {
  if (!(lat in LAT_TO_CYR)) {
    LAT_TO_CYR[lat] = cyr;
  }
}

const SORTED_LAT_TOKENS = Object.keys(LAT_TO_CYR).sort((a, b) => b.length - a.length);

export type CapitalizeMode = 'none' | 'first' | 'words';

function capitalizeWordHyphens(word: string, capAllParts: boolean): string {
  return word
    .split('-')
    .map((part, idx) => {
      if (!part) return '';
      if (!capAllParts && idx > 0) return part;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join('-');
}

/**
 * Converts a Cyrillic string into a URL-safe Latin slug.
 * Punctuation and quotes become separators; in-word hyphens encode as `--`, spaces as `-`.
 */
export function toSlug(text: string): string {
  if (!text) return '';

  const withPunctuationAsSpace = text
    .toLowerCase()
    // Preserve in-word hyphens between letters/digits (e.g. Saltykov-Shchedrin)
    .replace(/([a-zа-яё0-9№])-([a-zа-яё0-9№])/g, '$1\u0001$2')
    // Replace quotes, punctuation, and other separators with spaces
    .replace(/[«»„“”"'.,!?:;()[\]{}/\\&+=*~^%$@#]+/g, ' ')
    .replaceAll('\u0001', '--')
    .trim()
    .replace(/[\s_]+/g, '-');

  let result = '';
  for (const char of withPunctuationAsSpace) {
    if (CYR_TO_LAT[char] !== undefined) {
      result += CYR_TO_LAT[char];
    } else if (/[a-z0-9-]/.test(char)) {
      result += char;
    }
  }

  return result.replace(/-{3,}/g, '--').replace(/^-+|-+$/g, '');
}

/**
 * Restores a string from a slug produced by toSlug.
 */
export function fromSlug(slug: string, capitalizeMode: CapitalizeMode = 'words'): string {
  if (!slug) return '';

  const rawWords = slug
    .trim()
    .toLowerCase()
    .replace(/--/g, '\u0000')
    .split('-')
    .filter((w) => w.length > 0);

  const decodedWords = rawWords.map((word) => {
    let decoded = '';
    let i = 0;

    while (i < word.length) {
      if (word[i] === '\u0000') {
        decoded += '-';
        i += 1;
        continue;
      }

      let matched = false;
      for (const token of SORTED_LAT_TOKENS) {
        if (word.startsWith(token, i)) {
          decoded += LAT_TO_CYR[token];
          i += token.length;
          matched = true;
          break;
        }
      }

      if (!matched) {
        decoded += word[i];
        i += 1;
      }
    }

    return decoded;
  });

  if (decodedWords.length === 0) return '';

  if (capitalizeMode === 'none') {
    return decodedWords.join(' ');
  }

  if (capitalizeMode === 'first') {
    const joined = decodedWords.join(' ');
    return joined.charAt(0).toUpperCase() + joined.slice(1);
  }

  return decodedWords.map((w) => capitalizeWordHyphens(w, true)).join(' ');
}
