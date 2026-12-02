export type HomeJsonLdInput = {
  siteUrl: string;
  siteName: string;
  description: string;
  /** BCP-47 language, e.g. `ru-RU`. */
  inLanguage: string;
  logoUrl: string;
  homeUrl: string;
  /**
   * Google SearchAction template; must include the literal `{search_term_string}`
   * placeholder (e.g. `https://example.com/search/{search_term_string}`).
   */
  searchUrlTemplate: string;
  email?: string;
  sameAs?: string[];
};

/** Homepage `@graph` with Organization + WebSite (+ SearchAction). */
export function buildHomeJsonLd(input: HomeJsonLdInput): Record<string, unknown> {
  const site = input.siteUrl.replace(/\/+$/, '');
  const orgId = `${site}/#organization`;
  const websiteId = `${site}/#website`;

  const sameAs = (input.sameAs || []).filter(Boolean);
  const email = input.email?.trim();

  const organization: Record<string, unknown> = {
    '@type': 'NewsMediaOrganization',
    '@id': orgId,
    name: input.siteName,
    url: site,
    logo: {
      '@type': 'ImageObject',
      url: input.logoUrl,
    },
    description: input.description,
  };

  if (sameAs.length > 0) {
    organization.sameAs = sameAs;
  }

  if (email) {
    organization.contactPoint = {
      '@type': 'ContactPoint',
      contactType: 'editorial',
      email,
    };
  }

  const website: Record<string, unknown> = {
    '@type': 'WebSite',
    '@id': websiteId,
    url: input.homeUrl,
    name: input.siteName,
    description: input.description,
    inLanguage: input.inLanguage,
    publisher: { '@id': orgId },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: input.searchUrlTemplate,
      },
      'query-input': 'required name=search_term_string',
    },
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [organization, website],
  };
}
