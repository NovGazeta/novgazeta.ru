import 'dotenv/config';
import fsSync from 'node:fs';
import path from 'node:path';

type SecretReader = (key: string) => string | undefined;

/**
 * Astro `access: 'secret'` values are often absent from `process.env` in SSR.
 * Middleware registers `getSecret` from `astro:env/server` so `readEnv` can see them.
 */
let astroSecretReader: SecretReader | undefined;

export function registerAstroSecretReader(reader: SecretReader): void {
  astroSecretReader = reader;
}

function readImportMetaEnv(key: string): string {
  try {
    const env = import.meta.env as Record<string, unknown> | undefined;
    const value = env?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  } catch {
    // Node scripts / non-Vite runners have no Vite-injected import.meta.env
  }
  return '';
}

/**
 * Read the first non-empty env value among the given `PUBLIC_*` / `PRIVATE_*` keys.
 * Order: `process.env` → `import.meta.env` → Astro `getSecret` (when registered).
 */
export function readEnv(...keys: string[]): string {
  for (const key of keys) {
    const fromProcess = process.env[key]?.trim();
    if (fromProcess) return fromProcess;
    const fromMeta = readImportMetaEnv(key);
    if (fromMeta) return fromMeta;
    const fromAstro = astroSecretReader?.(key)?.trim();
    if (fromAstro) return fromAstro;
  }
  return '';
}

export function readEnvFlag(...keys: string[]): boolean {
  const raw = readEnv(...keys).toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

export function loadEnvFile(customPath?: string) {
  const candidates = customPath
    ? [path.resolve(process.cwd(), customPath)]
    : [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '.env.local')];

  for (const envPath of candidates) {
    if (!fsSync.existsSync(envPath)) continue;

    if (typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envPath);
    } else {
      const content = fsSync.readFileSync(envPath, 'utf-8');
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIndex = trimmed.indexOf('=');
        if (eqIndex === -1) continue;

        const key = trimmed.slice(0, eqIndex).trim();
        let value = trimmed.slice(eqIndex + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (process.env[key] === undefined) {
          process.env[key] = value;
        }
      }
    }
  }
}

export function getEnvFlagPath(): string | undefined {
  const args = process.argv.slice(2);

  for (const [index, arg] of args.entries()) {
    if (arg.startsWith('--env-file=')) {
      return arg.slice('--env-file='.length);
    }
    if (arg === '--env-file') {
      return args[index + 1];
    }
  }

  return undefined;
}
