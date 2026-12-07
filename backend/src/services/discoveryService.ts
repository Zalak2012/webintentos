import { resolveCanonicalWebsiteDomain } from '../config/env';
import {
  completeCrawlJob,
  createCrawlJob,
  getAllWebsitePagesCompact,
  getCacheMetadata,
  getLatestCrawlJob,
  getPageCategoryCounts,
  getTotalElementCountForWebsite,
  getWebsiteByDomain,
  isCacheValid,
  markWebsiteCrawled,
  upsertCacheMetadata,
  upsertDiscoveredPages,
  upsertWebsite,
  type UpsertPageInput,
} from '../db/websiteRepository';
import type { PageMetadataResult, RuntimeConfig } from '../types';
import { HttpError } from '../utils/response';
import { classifyPage } from './classificationService';
import { fetchBatchPageMetadata } from './metadataService';
import { fetchRobotsPolicy, isPathAllowedByRobots } from './robotsService';
import { extractSitemapEntries } from './sitemapService';

export function buildDiscoveryCacheKey(canonicalDomain: string): string {
  return `website:${canonicalDomain}:discovery`;
}

export interface DiscoveryResult {
  domain: string;
  sitemapUrl: string;
  cacheStatus: 'hit' | 'miss' | 'refreshed';
  cacheExpiresAt: string | null;
  lastCrawledAt: string | null;
  sitemapsProcessed: number;
  pagesDiscovered: number;
  pagesMetadataProcessed: number;
  rejectedUrlsCount: number;
  categories: Array<{ category: string; count: number }>;
}

export async function runWebsiteDiscovery(options: {
  db: D1Database;
  config: RuntimeConfig;
  domain: string;
  forceRefresh: boolean;
  fetchImpl?: typeof fetch;
  now?: Date;
}): Promise<DiscoveryResult> {
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const canonicalDomain = resolveCanonicalWebsiteDomain(
    options.domain,
    options.config.supportedDomains,
  );

  if (!options.config.supportedDomains.includes(canonicalDomain)) {
    throw new HttpError(
      403,
      'UNSUPPORTED_DOMAIN',
      `Domain "${canonicalDomain}" is not in supported domains.`,
    );
  }

  const cacheKey = buildDiscoveryCacheKey(canonicalDomain);
  const existingWebsite = await getWebsiteByDomain(options.db, canonicalDomain);
  const existingCache = await getCacheMetadata(options.db, cacheKey);

  if (!options.forceRefresh && existingWebsite && isCacheValid(existingCache, now)) {
    const [existingPages, categories] = await Promise.all([
      getAllWebsitePagesCompact(options.db, existingWebsite.id),
      getPageCategoryCounts(options.db, existingWebsite.id),
    ]);

    if (existingPages.length > 0) {
      const processedCount = existingPages.filter(
        (p) => p.metadata_status !== 'pending',
      ).length;
      return {
        domain: canonicalDomain,
        sitemapUrl: existingWebsite.sitemap_url,
        cacheStatus: 'hit',
        cacheExpiresAt: existingCache?.expires_at ?? null,
        lastCrawledAt: existingWebsite.last_crawled_at,
        sitemapsProcessed: 0,
        pagesDiscovered: existingPages.length,
        pagesMetadataProcessed: processedCount,
        rejectedUrlsCount: 0,
        categories,
      };
    }
  }

  const defaultSitemapUrl = `https://${canonicalDomain}/sitemap.xml`;
  const website = await upsertWebsite(
    options.db,
    canonicalDomain,
    existingWebsite?.sitemap_url ?? defaultSitemapUrl,
    nowIso,
  );
  const jobId = await createCrawlJob(options.db, website.id, nowIso);

  try {
    const robots = await fetchRobotsPolicy(
      canonicalDomain,
      options.config.supportedDomains,
      options.config.crawlTimeoutMs,
      options.fetchImpl,
    );

    const sitemapUrl = robots.sitemapUrls[0] ?? defaultSitemapUrl;
    if (sitemapUrl !== website.sitemap_url) {
      await upsertWebsite(options.db, canonicalDomain, sitemapUrl, nowIso);
    }

    const sitemapOutput = await extractSitemapEntries({
      sitemapUrl,
      allowedDomains: options.config.supportedDomains,
      maxSitemaps: options.config.crawlMaxSitemaps,
      maxUrls: options.config.crawlMaxUrls,
      timeoutMs: options.config.crawlTimeoutMs,
      fetchImpl: options.fetchImpl,
    });

    const allowedEntries = sitemapOutput.entries.filter((entry) =>
      isPathAllowedByRobots(entry.path, robots),
    );

    if (allowedEntries.length === 0) {
      throw new HttpError(
        403,
        'ROBOTS_DISALLOWED',
        'No sitemap URLs are permitted by robots.txt.',
      );
    }

    const existingStoredPages = await getAllWebsitePagesCompact(options.db, website.id);
    const existingByUrl = new Map(existingStoredPages.map((p) => [p.url, p]));

    const maxMetadata = options.config.crawlMaxMetadataPages;
    const isNumberedProductClone = (path: string) => /\/product\/\d+(?:\/|$)/i.test(path);
    const unextracted = allowedEntries.filter(
      (entry) => existingByUrl.get(entry.url)?.metadata_status !== 'extracted',
    );
    const structuralPending = unextracted.filter((e) => !isNumberedProductClone(e.path));
    const productClonePending = unextracted.filter((e) => isNumberedProductClone(e.path));
    const alreadyExtracted = allowedEntries.filter(
      (entry) => existingByUrl.get(entry.url)?.metadata_status === 'extracted',
    );

    const prioritizedForMetadata = [
      ...structuralPending,
      ...productClonePending,
      ...(options.forceRefresh ? alreadyExtracted : []),
    ];

    const metadataUrls = prioritizedForMetadata
      .slice(0, maxMetadata)
      .map((entry) => entry.url);

    const metadataMap = await fetchBatchPageMetadata(metadataUrls, {
      allowedDomains: options.config.supportedDomains,
      timeoutMs: options.config.crawlTimeoutMs,
      maxPages: maxMetadata,
      fetchImpl: options.fetchImpl,
    });

    const pagesToUpsert: UpsertPageInput[] = allowedEntries.map((entry) => {
      const meta: PageMetadataResult | undefined = metadataMap.get(entry.url);
      const prior = existingByUrl.get(entry.url);
      const resolvedTitle = meta?.title ?? prior?.title ?? null;
      const resolvedDescription = meta?.description ?? prior?.description ?? null;
      const resolvedCanonical = meta?.canonicalUrl ?? prior?.canonical_url ?? null;
      const resolvedH1 = meta?.h1 ?? prior?.h1 ?? null;
      const resolvedHttpStatus = meta?.httpStatus ?? prior?.http_status ?? null;
      const resolvedMetadataStatus = meta?.metadataStatus ?? prior?.metadata_status ?? 'pending';
      const resolvedMetadataError =
        meta !== undefined ? meta.metadataError : (prior?.metadata_error ?? null);
      const resolvedLastCrawled =
        meta?.lastCrawledAt ?? prior?.last_crawled_at ?? null;

      const classification = classifyPage({
        path: entry.path,
        title: resolvedTitle,
        description: resolvedDescription,
        h1: resolvedH1,
        httpStatus: resolvedHttpStatus,
      });

      return {
        url: entry.url,
        path: entry.path,
        title: resolvedTitle,
        description: resolvedDescription,
        canonicalUrl: resolvedCanonical,
        h1: resolvedH1,
        pageType: classification.pageType,
        classificationConfidence: classification.confidence,
        classificationReason: classification.reason,
        httpStatus: resolvedHttpStatus,
        metadataStatus: resolvedMetadataStatus,
        metadataError: resolvedMetadataError,
        sourceSitemap: entry.sourceSitemap,
        lastModified: entry.lastModified,
        lastCrawledAt: resolvedLastCrawled,
      };
    });

    const totalExtractedCount = pagesToUpsert.filter(
      (p) => p.metadataStatus === 'extracted' || p.metadataStatus === 'partial',
    ).length;

    const completedAt = new Date().toISOString();
    await upsertDiscoveredPages(options.db, website.id, pagesToUpsert, completedAt);
    await markWebsiteCrawled(options.db, website.id, completedAt);
    await completeCrawlJob(
      options.db,
      jobId,
      'completed',
      allowedEntries.length,
      totalExtractedCount,
      null,
      completedAt,
    );

    const cacheRecord = await upsertCacheMetadata(
      options.db,
      cacheKey,
      options.config.cacheTtlSeconds,
      options.forceRefresh ? 'manual_refresh' : 'sitemap_discovery',
      new Date(),
    );

    const categories = await getPageCategoryCounts(options.db, website.id);

    return {
      domain: canonicalDomain,
      sitemapUrl,
      cacheStatus: options.forceRefresh ? 'refreshed' : 'miss',
      cacheExpiresAt: cacheRecord.expires_at,
      lastCrawledAt: completedAt,
      sitemapsProcessed: sitemapOutput.sitemapsProcessed,
      pagesDiscovered: allowedEntries.length,
      pagesMetadataProcessed: metadataMap.size,
      rejectedUrlsCount: sitemapOutput.rejectedUrls.length,
      categories,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Discovery failed.';
    await completeCrawlJob(
      options.db,
      jobId,
      'failed',
      0,
      0,
      message,
      new Date().toISOString(),
    ).catch(() => {});
    throw error;
  }
}

export async function getWebsiteStatusSummary(options: {
  db: D1Database;
  config: RuntimeConfig;
  domain: string;
  now?: Date;
}) {
  const now = options.now ?? new Date();
  const canonicalDomain = resolveCanonicalWebsiteDomain(
    options.domain,
    options.config.supportedDomains,
  );

  const website = await getWebsiteByDomain(options.db, canonicalDomain);
  const cacheEntry = await getCacheMetadata(
    options.db,
    buildDiscoveryCacheKey(canonicalDomain),
  );

  if (!website) {
    return {
      domain: canonicalDomain,
      discoveryCompleted: false,
      lastCrawledAt: null,
      totalPages: 0,
      cacheStatus: 'empty' as const,
      cacheExpiresAt: null,
      latestCrawlJob: null,
      categories: [],
      elementsCount: 0,
    };
  }

  const [pages, latestCrawlJob, categories, elementsCount] = await Promise.all([
    getAllWebsitePagesCompact(options.db, website.id),
    getLatestCrawlJob(options.db, website.id),
    getPageCategoryCounts(options.db, website.id),
    getTotalElementCountForWebsite(options.db, website.id),
  ]);

  const cacheValid = isCacheValid(cacheEntry, now);
  const cacheStatus: 'valid' | 'expired' | 'empty' = !cacheEntry
    ? 'empty'
    : cacheValid
      ? 'valid'
      : 'expired';

  return {
    domain: canonicalDomain,
    discoveryCompleted: pages.length > 0,
    lastCrawledAt: website.last_crawled_at,
    totalPages: pages.length,
    cacheStatus,
    cacheExpiresAt: cacheEntry?.expires_at ?? null,
    latestCrawlJob,
    categories,
    elementsCount,
  };
}
