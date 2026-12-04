import type { MetadataExtractionStatus, PageMetadataResult } from '../types';
import { safeFetchWithLimits, validateCrawlUrl } from '../utils/urlSecurity';

const DEFAULT_PAGE_MAX_BYTES = 512 * 1024; // 512 KB
const DEFAULT_CONCURRENCY = 4;

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]*>/g, ' '));
}

function parseAttributes(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(val);
  }
  return attrs;
}

export interface ExtractedHtmlFields {
  title: string | null;
  description: string | null;
  canonicalUrl: string | null;
  h1: string | null;
}

/**
 * Safely extracts static HTML metadata without executing any scripts.
 */
export function extractHtmlMetadata(
  html: string,
  pageUrl: string,
  allowedDomains: readonly string[],
): ExtractedHtmlFields {
  // Strip script and style bodies so tags inside inline JS strings are never misread as metadata.
  const sanitizedHtml = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(sanitizedHtml);
  const title = titleMatch ? stripTags(titleMatch[1]) || null : null;

  let description: string | null = null;
  let ogDescription: string | null = null;
  const metaRegex = /<meta\b([^>]*?)>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaRegex.exec(sanitizedHtml)) !== null) {
    const attrs = parseAttributes(metaMatch[1]);
    const name = attrs.name?.toLowerCase();
    const property = attrs.property?.toLowerCase();
    if (name === 'description' && attrs.content) {
      description = attrs.content || null;
      break;
    }
    if (property === 'og:description' && attrs.content && !ogDescription) {
      ogDescription = attrs.content || null;
    }
  }
  description = description ?? ogDescription;

  let canonicalUrl: string | null = null;
  const linkRegex = /<link\b([^>]*?)>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkRegex.exec(sanitizedHtml)) !== null) {
    const attrs = parseAttributes(linkMatch[1]);
    const relTokens = (attrs.rel ?? '').toLowerCase().split(/\s+/);
    if (relTokens.includes('canonical') && attrs.href) {
      try {
        const resolved = new URL(attrs.href, pageUrl).toString();
        const validated = validateCrawlUrl(resolved, allowedDomains);
        canonicalUrl = validated.url;
      } catch {
        // Keep unverified canonical href null if invalid/external rather than trusting it.
        canonicalUrl = null;
      }
      break;
    }
  }

  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(sanitizedHtml);
  const h1 = h1Match ? stripTags(h1Match[1]) || null : null;

  return {
    title,
    description,
    canonicalUrl,
    h1,
  };
}

export async function fetchPageMetadata(
  url: string,
  options: {
    allowedDomains: readonly string[];
    timeoutMs: number;
    maxBytes?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<PageMetadataResult> {
  const crawledAt = new Date().toISOString();

  try {
    const result = await safeFetchWithLimits(url, {
      allowedDomains: options.allowedDomains,
      timeoutMs: options.timeoutMs,
      maxBytes: options.maxBytes ?? DEFAULT_PAGE_MAX_BYTES,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      fetchImpl: options.fetchImpl,
    });

    if (result.status >= 400) {
      return {
        url,
        title: null,
        description: null,
        canonicalUrl: null,
        h1: null,
        httpStatus: result.status,
        metadataStatus: 'failed',
        metadataError: `HTTP ${result.status} returned while fetching page.`,
        lastCrawledAt: crawledAt,
      };
    }

    const isHtml =
      !result.contentType ||
      result.contentType.toLowerCase().includes('text/html') ||
      result.contentType.toLowerCase().includes('application/xhtml+xml');

    if (!isHtml) {
      return {
        url,
        title: null,
        description: null,
        canonicalUrl: null,
        h1: null,
        httpStatus: result.status,
        metadataStatus: 'partial',
        metadataError: `Non-HTML content type: ${result.contentType}`,
        lastCrawledAt: crawledAt,
      };
    }

    const fields = extractHtmlMetadata(result.bodyText, result.finalUrl, options.allowedDomains);
    const hasAnyMetadata = Boolean(fields.title || fields.description || fields.h1);

    const metadataStatus: MetadataExtractionStatus =
      fields.title && fields.h1
        ? 'extracted'
        : hasAnyMetadata
          ? 'partial'
          : 'partial';

    return {
      url,
      title: fields.title,
      description: fields.description,
      canonicalUrl: fields.canonicalUrl,
      h1: fields.h1,
      httpStatus: result.status,
      metadataStatus,
      metadataError: hasAnyMetadata
        ? null
        : 'Page returned minimal or client-rendered HTML without static title/h1 metadata.',
      lastCrawledAt: crawledAt,
    };
  } catch (error) {
    return {
      url,
      title: null,
      description: null,
      canonicalUrl: null,
      h1: null,
      httpStatus: null,
      metadataStatus: 'failed',
      metadataError:
        error instanceof Error ? error.message : 'Failed to extract page metadata.',
      lastCrawledAt: crawledAt,
    };
  }
}

export async function fetchBatchPageMetadata(
  urls: readonly string[],
  options: {
    allowedDomains: readonly string[];
    timeoutMs: number;
    maxPages: number;
    concurrency?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<Map<string, PageMetadataResult>> {
  const targets = urls.slice(0, options.maxPages);
  const results = new Map<string, PageMetadataResult>();
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);

  let index = 0;
  async function worker(): Promise<void> {
    while (index < targets.length) {
      const currentUrl = targets[index];
      index += 1;
      const meta = await fetchPageMetadata(currentUrl, options);
      results.set(currentUrl, meta);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, targets.length) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}
