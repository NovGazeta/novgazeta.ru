export type LlmsTxtLink = {
  title: string;
  path: string;
  note?: string;
};

export type LlmsTxtInput = {
  siteName: string;
  description: string;
  /** Locale `footerTagline` — extends the blockquote summary after description. */
  footerTagline: string;
  siteUrl: string;
  locale: string;
  multilingual: boolean;
  mainPages: LlmsTxtLink[];
  discovery: LlmsTxtLink[];
  articles: LlmsTxtLink[];
};

function relPath(pathname: string): string {
  const cleaned = pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  return cleaned || './';
}

function linkLine(link: LlmsTxtLink): string {
  const href = relPath(link.path);
  return link.note ? `- [${link.title}](${href}): ${link.note}` : `- [${link.title}](${href})`;
}

/** Pure llms.txt (v2.1) formatter — safe to unit-test without Astro env. */
export function formatLlmsTxt(input: LlmsTxtInput): string {
  const site = input.siteUrl.replace(/\/+$/, '');
  const description = input.description.replace(/\.\s*$/, '').trim();
  const footerTagline = input.footerTagline.trim();
  const summary = footerTagline
    ? `> ${description}. ${footerTagline}`
    : `> ${description}.`;
  const lines: string[] = [
    `# ${input.siteName}`,
    '',
    summary,
    '',
    `Base URL: ${site}/`,
    '',
    '### When to use this site',
    '',
    `- Use ${input.siteName} when an agent needs recent or archived journalism (reports, interviews, analysis), not product docs or an API reference.`,
    '- Prefer Search for Agents for keyword or natural-language questions across articles; use RSS for a chronological feed; open individual article URLs for full text.',
    '- Do not treat this site as a general encyclopedia, official government source, or real-time wire service.',
    '',
    '### How to read content',
    '',
    '- HTML article pages include the full body in the raw response (no client-only hydration required for the main text).',
    '- Public discovery: `/llms.txt` (this file), `/sitemap.xml`, `/rss.xml`, and `/.well-known/search` (Search for Agents).',
    input.multilingual
      ? `- This deployment is multilingual; default locale for this file is \`${input.locale}\`. Locale-prefixed paths may also exist.`
      : `- This deployment uses a single locale (\`${input.locale}\`); public URLs omit the language prefix.`,
    '',
    '## Main pages',
    '',
    'Core navigation for humans and agents.',
    '',
    ...input.mainPages.map(linkLine),
    '',
    '## Discovery feeds',
    '',
    'Machine-readable entry points.',
    '',
    ...input.discovery.map(linkLine),
  ];

  if (input.articles.length > 0) {
    lines.push(
      '',
      '## Recent articles',
      '',
      'Newest published pieces (full text on each URL).',
      '',
      ...input.articles.map(linkLine)
    );
  }

  lines.push('');
  return lines.join('\n');
}
