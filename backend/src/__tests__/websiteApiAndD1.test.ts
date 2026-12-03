import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getAllWebsitePagesCompact,
  getCacheMetadata,
  getWebsiteByDomain,
  isCacheValid,
  upsertCacheMetadata,
  upsertDiscoveredPages,
  upsertWebsite,
} from '../db/websiteRepository';
import worker from '../index';
import type { WorkerEnv } from '../types';
import { createTestD1Database } from './d1TestAdapter';

function buildDiscoveryMockFetch() {
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://testingurl.dev/</loc></url>
      <url><loc>https://testingurl.dev/scraping/ecommerce/product/1</loc></url>
      <url><loc>https://testingurl.dev/scraping/auth/login</loc></url>
    </urlset>`;

  return vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/robots.txt')) {
      return new Response('User-agent: *\nAllow: /\nSitemap: https://testingurl.dev/sitemap.xml\n', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      });
    }
    if (url.endsWith('/sitemap.xml')) {
      return new Response(sitemapXml, {
        status: 200,
        headers: { 'Content-Type': 'application/xml' },
      });
    }
    if (url === 'https://testingurl.dev/') {
      return new Response(
        '<html><head><title>TestingURL Home</title><meta name="description" content="Test site"></head><body><h1>TestingURL.dev</h1></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    if (url.endsWith('/product/1')) {
      return new Response(
        '<html><head><title>ProBook Laptop</title></head><body><h1>ProBook Laptop</h1></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    return new Response(
      '<html><head><title>Login</title></head><body><h1>Sign In</h1></body></html>',
      { status: 200, headers: { 'Content-Type': 'text/html' } },
    );
  });
}

describe('D1 Repository, Caching, and Website API Routes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prevents duplicate pages and updates existing page records in D1', async () => {
    const db = createTestD1Database();
    const now = '2026-12-02T12:00:00.000Z';
    const website = await upsertWebsite(db, 'testingurl.dev', 'https://testingurl.dev/sitemap.xml', now);

    await upsertDiscoveredPages(
      db,
      website.id,
      [
        {
          url: 'https://testingurl.dev/',
          path: '/',
          title: 'Initial Title',
          description: 'Initial Desc',
          canonicalUrl: 'https://testingurl.dev/',
          h1: 'Home',
          pageType: 'homepage',
          classificationConfidence: 0.95,
          classificationReason: 'Root path',
          httpStatus: 200,
          metadataStatus: 'extracted',
          metadataError: null,
          sourceSitemap: 'https://testingurl.dev/sitemap.xml',
          lastModified: null,
          lastCrawledAt: now,
        },
      ],
      now,
    );

    const later = '2026-12-02T13:00:00.000Z';
    await upsertDiscoveredPages(
      db,
      website.id,
      [
        {
          url: 'https://testingurl.dev/',
          path: '/',
          title: 'Updated Title',
          description: 'Updated Desc',
          canonicalUrl: 'https://testingurl.dev/',
          h1: 'Updated Home',
          pageType: 'homepage',
          classificationConfidence: 0.98,
          classificationReason: 'Root path + metadata',
          httpStatus: 200,
          metadataStatus: 'extracted',
          metadataError: null,
          sourceSitemap: 'https://testingurl.dev/sitemap.xml',
          lastModified: null,
          lastCrawledAt: later,
        },
      ],
      later,
    );

    const storedWebsite = await getWebsiteByDomain(db, 'testingurl.dev');
    expect(storedWebsite?.id).toBe(website.id);

    const pages = await getAllWebsitePagesCompact(db, website.id);
    expect(pages).toHaveLength(1);
    expect(pages[0].title).toBe('Updated Title');
    expect(pages[0].h1).toBe('Updated Home');
  });

  it('detects cache validity and expiration accurately', async () => {
    const db = createTestD1Database();
    const t0 = new Date('2026-12-02T12:00:00.000Z');
    await upsertCacheMetadata(db, 'website:testingurl.dev:discovery', 60, 'sitemap_discovery', t0);

    const entry = await getCacheMetadata(db, 'website:testingurl.dev:discovery');
    expect(isCacheValid(entry, new Date('2026-12-02T12:00:30.000Z'))).toBe(true);
    expect(isCacheValid(entry, new Date('2026-12-02T12:01:05.000Z'))).toBe(false);
  });

  it('handles full discovery, cached status, pagination, detail, refresh, and DOM inspection APIs', async () => {
    const db = createTestD1Database();
    const env: WorkerEnv = {
      DB: db,
      APP_ENV: 'development',
      APP_VERSION: '0.3.0-phase3',
      CACHE_TTL_SECONDS: '3600',
    };

    const mockFetch = buildDiscoveryMockFetch();
    vi.stubGlobal('fetch', mockFetch);

    // 1. Initial status before discovery
    const statusBefore = await worker.fetch(
      new Request('https://local/api/website/status?domain=testingurl.dev'),
      env,
    );
    expect(statusBefore.status).toBe(200);
    const statusBeforeJson = (await statusBefore.json()) as {
      ok: boolean;
      data: { discoveryCompleted: boolean; cacheStatus: string; totalPages: number };
    };
    expect(statusBeforeJson.data.discoveryCompleted).toBe(false);
    expect(statusBeforeJson.data.cacheStatus).toBe('empty');
    expect(statusBeforeJson.data.totalPages).toBe(0);

    // 2. Discover pages from sitemap
    const discoverRes = await worker.fetch(
      new Request('https://local/api/website/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'testingurl.dev' }),
      }),
      env,
    );
    expect(discoverRes.status).toBe(200);
    const discoverJson = (await discoverRes.json()) as {
      ok: boolean;
      data: { pagesDiscovered: number; cacheStatus: string };
    };
    expect(discoverJson.data.pagesDiscovered).toBe(3);
    expect(discoverJson.data.cacheStatus).toBe('miss');
    const callsAfterFirstDiscover = mockFetch.mock.calls.length;

    // 3. Second discover hits valid D1 cache without crawling again
    const cachedDiscoverRes = await worker.fetch(
      new Request('https://local/api/website/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'www.testingurl.dev' }),
      }),
      env,
    );
    const cachedDiscoverJson = (await cachedDiscoverRes.json()) as {
      ok: boolean;
      data: { cacheStatus: string; pagesDiscovered: number };
    };
    expect(cachedDiscoverJson.data.cacheStatus).toBe('hit');
    expect(cachedDiscoverJson.data.pagesDiscovered).toBe(3);
    expect(mockFetch.mock.calls.length).toBe(callsAfterFirstDiscover);

    // 4. Paginated page list
    const pagesRes = await worker.fetch(
      new Request('https://local/api/website/pages?domain=testingurl.dev&page=1&limit=2'),
      env,
    );
    expect(pagesRes.status).toBe(200);
    const pagesJson = (await pagesRes.json()) as {
      ok: boolean;
      data: {
        pages: Array<{ id: number; url: string }>;
        pagination: { total: number; totalPages: number };
      };
    };
    expect(pagesJson.data.pages).toHaveLength(2);
    expect(pagesJson.data.pagination.total).toBe(3);
    expect(pagesJson.data.pagination.totalPages).toBe(2);

    // 5. Inspect DOM elements for page 1
    const inspectRes = await worker.fetch(
      new Request('https://local/api/website/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: 'https://testingurl.dev/',
          title: 'TestingURL Home',
          elements: [
            {
              tag: 'button',
              elementType: 'button',
              text: 'Explore',
              accessibleName: 'Explore',
              selector: 'button#explore',
              attributes: { type: 'button', value: 'should-be-stripped' },
              isVisible: true,
              isDisabled: false,
            },
          ],
        }),
      }),
      env,
    );
    expect(inspectRes.status).toBe(200);
    const inspectJson = (await inspectRes.json()) as {
      ok: boolean;
      data: { pageId: number; elementsStored: number };
    };
    expect(inspectJson.data.elementsStored).toBe(1);

    // 6. Page detail includes stored element with sensitive attribute stripped
    const detailRes = await worker.fetch(
      new Request(`https://local/api/website/pages/${inspectJson.data.pageId}`),
      env,
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      ok: boolean;
      data: {
        page: { url: string };
        elements: Array<{ selector: string; attributes_json: string }>;
      };
    };
    expect(detailJson.data.page.url).toBe('https://testingurl.dev/');
    expect(detailJson.data.elements).toHaveLength(1);
    expect(detailJson.data.elements[0].attributes_json).not.toContain('should-be-stripped');

    // 7. Structure overview
    const structureRes = await worker.fetch(
      new Request('https://local/api/website/structure?domain=testingurl.dev'),
      env,
    );
    expect(structureRes.status).toBe(200);
    const structureJson = (await structureRes.json()) as {
      ok: boolean;
      data: { statistics: { totalPages: number; elementsCount: number } };
    };
    expect(structureJson.data.statistics.totalPages).toBe(3);
    expect(structureJson.data.statistics.elementsCount).toBe(1);

    // 8. Refresh bypasses cache
    const refreshRes = await worker.fetch(
      new Request('https://local/api/website/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'testingurl.dev' }),
      }),
      env,
    );
    expect(refreshRes.status).toBe(200);
    const refreshJson = (await refreshRes.json()) as {
      ok: boolean;
      data: { cacheStatus: string };
    };
    expect(refreshJson.data.cacheStatus).toBe('refreshed');
    expect(mockFetch.mock.calls.length).toBeGreaterThan(callsAfterFirstDiscover);

    // 9. Invalid requests rejected cleanly
    const badPageId = await worker.fetch(
      new Request('https://local/api/website/pages/abc'),
      env,
    );
    expect(badPageId.status).toBe(400);

    const unsupportedDomain = await worker.fetch(
      new Request('https://local/api/website/status?domain=google.com'),
      env,
    );
    expect(unsupportedDomain.status).toBe(403);
  });
});
