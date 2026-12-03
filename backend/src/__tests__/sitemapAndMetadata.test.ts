import { describe, expect, it, vi } from 'vitest';
import { classifyPage } from '../services/classificationService';
import { extractHtmlMetadata, fetchPageMetadata } from '../services/metadataService';
import { extractSitemapEntries, parseSitemapXml } from '../services/sitemapService';

const ALLOWED_DOMAINS = ['testingurl.dev', 'www.testingurl.dev'];

describe('Sitemap Extraction, Metadata & Classification', () => {
  describe('Sitemap extraction', () => {
    it('extracts and deduplicates URLs from a standard sitemap', async () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://testingurl.dev/</loc><lastmod>2026-12-01</lastmod></url>
          <url><loc>https://testingurl.dev/scraping/ecommerce</loc></url>
          <url><loc>https://testingurl.dev/scraping/ecommerce</loc></url>
          <url><loc>https://www.testingurl.dev/contact</loc></url>
        </urlset>`;

      const mockFetch = vi.fn().mockResolvedValue(
        new Response(xml, { status: 200, headers: { 'Content-Type': 'application/xml' } }),
      );

      const output = await extractSitemapEntries({
        sitemapUrl: 'https://testingurl.dev/sitemap.xml',
        allowedDomains: ALLOWED_DOMAINS,
        maxSitemaps: 5,
        maxUrls: 50,
        timeoutMs: 3000,
        fetchImpl: mockFetch as unknown as typeof fetch,
      });

      expect(output.sitemapsProcessed).toBe(1);
      expect(output.entries).toHaveLength(3);
      expect(output.entries.map((e) => e.url)).toEqual([
        'https://testingurl.dev/',
        'https://testingurl.dev/scraping/ecommerce',
        'https://www.testingurl.dev/contact',
      ]);
      expect(output.entries[0].lastModified).toBe('2026-12-01');
    });

    it('parses sitemapindex and recursively fetches child sitemaps', async () => {
      const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
        <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <sitemap><loc>https://testingurl.dev/sitemap-products.xml</loc></sitemap>
          <sitemap><loc>https://evil.example.com/sitemap.xml</loc></sitemap>
        </sitemapindex>`;

      const childXml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://testingurl.dev/scraping/ecommerce/product/1</loc></url>
        </urlset>`;

      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url === 'https://testingurl.dev/sitemap.xml') {
          return new Response(indexXml, { status: 200 });
        }
        if (url === 'https://testingurl.dev/sitemap-products.xml') {
          return new Response(childXml, { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      });

      const output = await extractSitemapEntries({
        sitemapUrl: 'https://testingurl.dev/sitemap.xml',
        allowedDomains: ALLOWED_DOMAINS,
        maxSitemaps: 5,
        maxUrls: 50,
        timeoutMs: 3000,
        fetchImpl: mockFetch as unknown as typeof fetch,
      });

      expect(output.sitemapsProcessed).toBe(2);
      expect(output.entries).toHaveLength(1);
      expect(output.entries[0].path).toBe('/scraping/ecommerce/product/1');
      expect(output.rejectedUrls).toHaveLength(1);
      expect(output.rejectedUrls[0].url).toBe('https://evil.example.com/sitemap.xml');
    });

    it('rejects external domains and malformed URLs inside sitemap', async () => {
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
          <url><loc>https://testingurl.dev/http</loc></url>
          <url><loc>https://google.com/search</loc></url>
          <url><loc>http://testingurl.dev/insecure</loc></url>
          <url><loc>not-a-valid-url</loc></url>
        </urlset>`;

      const mockFetch = vi.fn().mockResolvedValue(new Response(xml, { status: 200 }));
      const output = await extractSitemapEntries({
        sitemapUrl: 'https://testingurl.dev/sitemap.xml',
        allowedDomains: ALLOWED_DOMAINS,
        maxSitemaps: 5,
        maxUrls: 50,
        timeoutMs: 3000,
        fetchImpl: mockFetch as unknown as typeof fetch,
      });

      expect(output.entries).toHaveLength(1);
      expect(output.entries[0].url).toBe('https://testingurl.dev/http');
      expect(output.rejectedUrls).toHaveLength(3);
    });

    it('throws structured errors on invalid XML, empty sitemap, and timeouts', async () => {
      expect(() => parseSitemapXml('<html><body>Error</body></html>')).toThrow(
        'Expected XML sitemap',
      );
      expect(() =>
        parseSitemapXml('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>'),
      ).toThrow('no <url> entries');

      const timeoutFetch = vi.fn().mockRejectedValue(
        Object.assign(new Error('Aborted'), { name: 'AbortError' }),
      );
      await expect(
        extractSitemapEntries({
          sitemapUrl: 'https://testingurl.dev/sitemap.xml',
          allowedDomains: ALLOWED_DOMAINS,
          maxSitemaps: 5,
          maxUrls: 50,
          timeoutMs: 100,
          fetchImpl: timeoutFetch as unknown as typeof fetch,
        }),
      ).rejects.toMatchObject({ status: 504, code: 'UPSTREAM_TIMEOUT' });
    });
  });

  describe('Page metadata extraction', () => {
    it('extracts title, meta description, canonical URL, and h1 without executing scripts', () => {
      const html = `<!doctype html>
        <html>
          <head>
            <title>Laptops Category &amp; Deals</title>
            <meta content="Browse laptops for testing." name="description" />
            <link rel="canonical" href="/scraping/ecommerce/category/laptops" />
            <script>window.__xss = "<title>Fake Title</title>";</script>
          </head>
          <body>
            <h1><span>Laptops</span> Collection</h1>
          </body>
        </html>`;

      const fields = extractHtmlMetadata(
        html,
        'https://testingurl.dev/scraping/ecommerce/category/laptops',
        ALLOWED_DOMAINS,
      );

      expect(fields).toEqual({
        title: 'Laptops Category & Deals',
        description: 'Browse laptops for testing.',
        canonicalUrl: 'https://testingurl.dev/scraping/ecommerce/category/laptops',
        h1: 'Laptops Collection',
      });
    });

    it('records failure status on 404 responses instead of inventing values', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/html' } }),
      );

      const result = await fetchPageMetadata('https://testingurl.dev/scraping/links/broken', {
        allowedDomains: ALLOWED_DOMAINS,
        timeoutMs: 3000,
        fetchImpl: mockFetch as unknown as typeof fetch,
      });

      expect(result.httpStatus).toBe(404);
      expect(result.metadataStatus).toBe('failed');
      expect(result.title).toBeNull();
      expect(result.metadataError).toContain('404');
    });
  });

  describe('Page classification', () => {
    it('classifies known categories using URL and metadata evidence', () => {
      expect(classifyPage({ path: '/', title: 'TestingURL.dev' }).pageType).toBe('homepage');
      expect(
        classifyPage({ path: '/scraping/ecommerce/product/1', title: 'Product 1' }).pageType,
      ).toBe('product_detail');
      expect(
        classifyPage({ path: '/scraping/ecommerce/category/laptops', title: 'Laptops' }).pageType,
      ).toBe('category_listing');
      expect(
        classifyPage({ path: '/scraping/auth/login', h1: 'Sign In' }).pageType,
      ).toBe('login_page');
      expect(
        classifyPage({ path: '/scraping/forms/basic', h1: 'Basic GET Form' }).pageType,
      ).toBe('form_page');
      expect(
        classifyPage({ path: '/scraping/pagination/page/1', title: 'Pagination' }).pageType,
      ).toBe('pagination_page');
      expect(
        classifyPage({ path: '/http', title: 'HTTP Inspector' }).pageType,
      ).toBe('data_api_page');
    });

    it('returns "unknown" when classification confidence is low', () => {
      const result = classifyPage({
        path: '/scraping/markup/obfuscated',
        title: null,
        description: null,
        h1: null,
        httpStatus: 200,
      });
      expect(result.pageType).toBe('unknown');
      expect(result.confidence).toBeLessThan(0.5);
    });
  });
});
