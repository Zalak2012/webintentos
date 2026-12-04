import type { SitemapEntry } from '../types';
import { HttpError } from '../utils/response';
import { safeFetchWithLimits, validateCrawlUrl } from '../utils/urlSecurity';

const DEFAULT_MAX_SITEMAP_BYTES = 2 * 1024 * 1024; // 2 MB
const DEFAULT_MAX_RECURSION_DEPTH = 3;

export interface ParsedSitemapDocument {
  kind: 'urlset' | 'sitemapindex';
  items: Array<{
    loc: string;
    lastmod: string | null;
  }>;
}

export interface SitemapExtractionOptions {
  sitemapUrl: string;
  allowedDomains: readonly string[];
  maxSitemaps: number;
  maxUrls: number;
  timeoutMs: number;
  maxBytes?: number;
  maxDepth?: number;
  fetchImpl?: typeof fetch;
}

export interface SitemapExtractionOutput {
  entries: SitemapEntry[];
  sitemapsProcessed: number;
  rejectedUrls: Array<{ url: string; reason: string }>;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function extractTagContent(block: string, tagName: string): string | null {
  const regex = new RegExp(
    `<(?:[a-z0-9_-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tagName}>`,
    'i',
  );
  const match = regex.exec(block);
  if (!match) {
    return null;
  }
  const value = decodeXmlEntities(match[1]);
  return value || null;
}

/**
 * Parses standard <urlset> or <sitemapindex> XML safely without executing scripts or external entities.
 */
export function parseSitemapXml(xmlText: string): ParsedSitemapDocument {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    throw new HttpError(422, 'EMPTY_SITEMAP', 'Sitemap response body is empty.');
  }

  if (/<html\b/i.test(trimmed) || /<!DOCTYPE\s+html\b/i.test(trimmed)) {
    throw new HttpError(
      422,
      'INVALID_SITEMAP_XML',
      'Expected XML sitemap but received an HTML document.',
    );
  }

  const hasUrlsetOpen = /<(?:[a-z0-9_-]+:)?urlset\b/i.test(trimmed);
  const hasUrlsetClose = /<\/(?:[a-z0-9_-]+:)?urlset>/i.test(trimmed);
  const hasIndexOpen = /<(?:[a-z0-9_-]+:)?sitemapindex\b/i.test(trimmed);
  const hasIndexClose = /<\/(?:[a-z0-9_-]+:)?sitemapindex>/i.test(trimmed);

  if (hasIndexOpen) {
    if (!hasIndexClose) {
      throw new HttpError(422, 'INVALID_SITEMAP_XML', 'Malformed XML: unclosed <sitemapindex> tag.');
    }
    const items: Array<{ loc: string; lastmod: string | null }> = [];
    const blockRegex = /<(?:[a-z0-9_-]+:)?sitemap\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?sitemap>/gi;
    let match: RegExpExecArray | null;
    while ((match = blockRegex.exec(trimmed)) !== null) {
      const loc = extractTagContent(match[1], 'loc');
      if (loc) {
        items.push({
          loc,
          lastmod: extractTagContent(match[1], 'lastmod'),
        });
      }
    }
    if (items.length === 0) {
      throw new HttpError(422, 'EMPTY_SITEMAP', 'Sitemap index contains no <sitemap> entries.');
    }
    return { kind: 'sitemapindex', items };
  }

  if (hasUrlsetOpen) {
    if (!hasUrlsetClose) {
      throw new HttpError(422, 'INVALID_SITEMAP_XML', 'Malformed XML: unclosed <urlset> tag.');
    }
    const items: Array<{ loc: string; lastmod: string | null }> = [];
    const blockRegex = /<(?:[a-z0-9_-]+:)?url\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?url>/gi;
    let match: RegExpExecArray | null;
    while ((match = blockRegex.exec(trimmed)) !== null) {
      const loc = extractTagContent(match[1], 'loc');
      if (loc) {
        items.push({
          loc,
          lastmod: extractTagContent(match[1], 'lastmod'),
        });
      }
    }
    if (items.length === 0) {
      throw new HttpError(422, 'EMPTY_SITEMAP', 'Sitemap contains no <url> entries.');
    }
    return { kind: 'urlset', items };
  }

  throw new HttpError(
    422,
    'INVALID_SITEMAP_XML',
    'Invalid sitemap XML: missing <urlset> or <sitemapindex> root element.',
  );
}

/**
 * Fetches and recursively extracts URLs from standard sitemaps and sitemap indexes,
 * enforcing allowlisting, deduplication, recursion depth, and volume limits.
 */
export async function extractSitemapEntries(
  options: SitemapExtractionOptions,
): Promise<SitemapExtractionOutput> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SITEMAP_BYTES;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_RECURSION_DEPTH;

  const seenSitemaps = new Set<string>();
  const dedupedEntries = new Map<string, SitemapEntry>();
  const rejectedUrls: Array<{ url: string; reason: string }> = [];
  let sitemapsProcessed = 0;

  async function processSitemap(rawSitemapUrl: string, depth: number): Promise<void> {
    if (depth > maxDepth) {
      throw new HttpError(
        422,
        'SITEMAP_DEPTH_EXCEEDED',
        `Sitemap recursion depth exceeded maximum of ${maxDepth}.`,
      );
    }

    if (sitemapsProcessed >= options.maxSitemaps) {
      return;
    }

    const validatedSitemap = validateCrawlUrl(rawSitemapUrl, options.allowedDomains);
    if (seenSitemaps.has(validatedSitemap.url)) {
      return;
    }
    seenSitemaps.add(validatedSitemap.url);
    sitemapsProcessed += 1;

    const response = await safeFetchWithLimits(validatedSitemap.url, {
      allowedDomains: options.allowedDomains,
      timeoutMs: options.timeoutMs,
      maxBytes,
      accept: 'application/xml,text/xml;q=0.9,*/*;q=0.1',
      fetchImpl: options.fetchImpl,
    });

    if (response.status === 404) {
      throw new HttpError(
        404,
        'SITEMAP_NOT_FOUND',
        `Sitemap not found at ${validatedSitemap.url} (HTTP 404).`,
      );
    }
    if (response.status >= 400) {
      throw new HttpError(
        502,
        'SITEMAP_FETCH_FAILED',
        `Failed to fetch sitemap ${validatedSitemap.url} (HTTP ${response.status}).`,
      );
    }

    const parsed = parseSitemapXml(response.bodyText);

    if (parsed.kind === 'sitemapindex') {
      for (const child of parsed.items) {
        if (sitemapsProcessed >= options.maxSitemaps || dedupedEntries.size >= options.maxUrls) {
          break;
        }
        try {
          validateCrawlUrl(child.loc, options.allowedDomains);
        } catch (err) {
          rejectedUrls.push({
            url: child.loc,
            reason: err instanceof Error ? err.message : 'Rejected child sitemap URL',
          });
          continue;
        }
        await processSitemap(child.loc, depth + 1);
      }
      return;
    }

    for (const item of parsed.items) {
      if (dedupedEntries.size >= options.maxUrls) {
        break;
      }
      try {
        const validatedPage = validateCrawlUrl(item.loc, options.allowedDomains);
        if (!dedupedEntries.has(validatedPage.url)) {
          dedupedEntries.set(validatedPage.url, {
            url: validatedPage.url,
            hostname: validatedPage.hostname,
            path: validatedPage.path,
            lastModified: item.lastmod,
            sourceSitemap: validatedSitemap.url,
          });
        }
      } catch (err) {
        rejectedUrls.push({
          url: item.loc,
          reason: err instanceof Error ? err.message : 'Rejected URL',
        });
      }
    }
  }

  await processSitemap(options.sitemapUrl, 0);

  if (dedupedEntries.size === 0) {
    throw new HttpError(
      422,
      'EMPTY_SITEMAP',
      'No valid supported URLs were found in the sitemap.',
      rejectedUrls.length > 0 ? { rejectedUrls } : undefined,
    );
  }

  return {
    entries: Array.from(dedupedEntries.values()),
    sitemapsProcessed,
    rejectedUrls,
  };
}
