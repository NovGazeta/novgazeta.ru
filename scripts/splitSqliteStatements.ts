/**
 * Strip SQL line (`--`) and block comments for DDL parsing.
 * Best-effort: schema files rarely embed comment markers inside string literals.
 */
export function stripSqliteComments(sql: string): string {
  const withoutBlocks = sql.replace(/\/\*[\s\S]*?\*\//g, '\n');
  return withoutBlocks
    .split('\n')
    .map((line) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith('--')) return '';
      const dash = line.indexOf('--');
      if (dash === -1) return line;
      return line.slice(0, dash);
    })
    .join('\n');
}

/**
 * Split SQLite DDL on `;` while keeping trigger bodies (`BEGIN … END;`) intact.
 * Block and line comments are removed first so commented `BEGIN`/`END` cannot
 * skew nesting depth.
 */
export function splitSqliteStatements(sql: string): string[] {
  const withoutComments = stripSqliteComments(sql);

  const statements: string[] = [];
  let current = '';
  let beginDepth = 0;
  const parts = withoutComments.split(/(\bBEGIN\b|\bEND\b|;)/gi);

  for (const part of parts) {
    if (!part) continue;
    if (/^BEGIN$/i.test(part)) {
      beginDepth += 1;
      current += part;
      continue;
    }
    if (/^END$/i.test(part)) {
      beginDepth = Math.max(0, beginDepth - 1);
      current += part;
      continue;
    }
    if (part === ';' && beginDepth === 0) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      continue;
    }
    current += part;
  }

  const trimmed = current.trim();
  if (trimmed) statements.push(trimmed);
  return statements;
}
