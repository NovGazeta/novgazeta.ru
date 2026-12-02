import { getSecret } from 'astro:env/server';
import { registerAstroSecretReader } from '@/lib/env';

/** Wire Astro env secrets into `readEnv` for SSR (D1/Turso/Supabase/Postgres keys, DATA_SOURCE, …). */
registerAstroSecretReader((key) => {
  const value = getSecret(key);
  return value == null ? undefined : String(value);
});
