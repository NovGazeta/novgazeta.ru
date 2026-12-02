/** Build href for a pagination page (page 1 uses firstPageUrl). */
export function getPageHref(page: number, baseUrl: string, firstPageUrl = baseUrl): string {
  if (page <= 1) return firstPageUrl;
  const cleanBase = baseUrl.replace(/\/$/, '');
  return `${cleanBase}/${page}`;
}

export function getAdjacentPageUrls(
  currentPage: number,
  totalPages: number,
  baseUrl: string,
  firstPageUrl = baseUrl
): { prevUrl?: string; nextUrl?: string } {
  return {
    prevUrl: currentPage > 1 ? getPageHref(currentPage - 1, baseUrl, firstPageUrl) : undefined,
    nextUrl:
      currentPage < totalPages ? getPageHref(currentPage + 1, baseUrl, firstPageUrl) : undefined,
  };
}
