/**
 * Fix articles where published_at drifted from the YYYY/MM/DD slug path
 * (import/edit stamps floating to the top of the homepage).
 *
 * Usage:
 *   node scripts/repair-slug-dates.mjs           # dry-run
 *   node scripts/repair-slug-dates.mjs --apply   # write (row-by-row for D1)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadEnv(file) {
  const text = readFileSync(resolve(file), 'utf8');
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([^#=\s]+)\s*=\s*(.*)$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const apply = process.argv.includes('--apply');
const env = loadEnv('.env.local');
const accountId = env.PRIVATE_CLOUDFLARE_ACCOUNT_ID;
const databaseId = env.PRIVATE_D1_DATABASE_ID;
const apiToken = env.PRIVATE_D1_API_TOKEN;

if (!accountId || !databaseId || !apiToken) {
  console.error('Missing D1 credentials in .env.local');
  process.exit(1);
}

async function query(sql, params = []) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql, params }),
    }
  );
  const payload = await response.json();
  if (!payload.success) {
    throw new Error(JSON.stringify(payload.errors));
  }
  return payload.result?.[0]?.results ?? [];
}

const selectSql = `
  SELECT id, slug, published_at, year, title
  FROM articles
  WHERE slug GLOB '[0-9][0-9][0-9][0-9]/[0-9][0-9]/[0-9][0-9]/*'
    AND ABS(
      julianday(replace(substr(slug, 1, 10), '/', '-'))
      - julianday(substr(published_at, 1, 10))
    ) > 2
  ORDER BY published_at DESC
`;

const rows = await query(selectSql);
console.log(`Found ${rows.length} article(s) with slug/date drift > 2 days`);

for (const row of rows) {
  const ymd = String(row.slug).slice(0, 10).replaceAll('/', '-');
  const timePart = String(row.published_at).slice(10);
  const next =
    ymd + (timePart.startsWith('T') ? timePart : timePart ? `T${timePart}` : 'T12:00:00.000Z');
  const year = Number(String(row.slug).slice(0, 4));
  console.log(`${row.slug}: ${row.published_at} → ${next}`);
  if (!apply) continue;

  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      await query(
        `UPDATE articles SET published_at = ?, year = ? WHERE id = ?`,
        [next, year, row.id]
      );
      break;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 5 || !/overloaded|timeout|reset/i.test(message)) throw error;
      const wait = 1500 * attempt;
      console.warn(`  retry ${attempt} after ${wait}ms: ${message.slice(0, 120)}`);
      await sleep(wait);
    }
  }
  await sleep(120);
}

if (!apply) {
  console.log('\nDry-run only. Re-run with --apply to write.');
  process.exit(0);
}

const remaining = await query(
  `SELECT COUNT(*) AS c FROM articles
   WHERE slug GLOB '[0-9][0-9][0-9][0-9]/[0-9][0-9]/[0-9][0-9]/*'
     AND ABS(
       julianday(replace(substr(slug, 1, 10), '/', '-'))
       - julianday(substr(published_at, 1, 10))
     ) > 2`
);
console.log(`Applied. Remaining mismatches: ${remaining[0]?.c ?? '?'}`);
