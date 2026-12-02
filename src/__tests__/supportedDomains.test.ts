import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_DOMAINS,
  detectWebsiteSupport,
  findSupportedDomainEntry,
  isHttpOrHttpsProtocol,
  normalizeHostname,
} from '../config/supportedDomains';

describe('supportedDomains centralized detection', () => {
  it('registers testingurl.dev with www support in centralized config', () => {
    expect(SUPPORTED_DOMAINS).toEqual([
      {
        domain: 'testingurl.dev',
        displayName: 'TestingURL.dev',
        includeWww: true,
      },
    ]);
  });

  it('normalizes hostnames cleanly', () => {
    expect(normalizeHostname('  TestingURL.DEV. ')).toBe('testingurl.dev');
    expect(normalizeHostname('WWW.TestingURL.dev')).toBe('www.testingurl.dev');
  });

  it('detects testingurl.dev and www.testingurl.dev as supported on http/https', () => {
    for (const host of ['testingurl.dev', 'www.testingurl.dev', 'WWW.TESTINGURL.DEV']) {
      const httpsResult = detectWebsiteSupport(host, 'https:');
      expect(httpsResult.isSupported).toBe(true);
      expect(httpsResult.status).toBe('supported');
      expect(httpsResult.displayName).toBe('TestingURL.dev');

      const httpResult = detectWebsiteSupport(host, 'http:');
      expect(httpResult.isSupported).toBe(true);
    }
  });

  it('marks other HTTP/HTTPS sites such as google.com as coming_soon', () => {
    const google = detectWebsiteSupport('www.google.com', 'https:');
    expect(google.isSupported).toBe(false);
    expect(google.isHttpProtocol).toBe(true);
    expect(google.status).toBe('coming_soon');
    expect(google.displayName).toBeNull();
  });

  it('does not falsely match partial or lookalike domain names', () => {
    expect(findSupportedDomainEntry('fake-testingurl.dev')).toBeNull();
    expect(findSupportedDomainEntry('testingurl.dev.evil.com')).toBeNull();
    expect(findSupportedDomainEntry('sub.testingurl.dev')).toBeNull();
  });

  it('rejects non-HTTP/HTTPS protocols', () => {
    expect(isHttpOrHttpsProtocol('chrome:')).toBe(false);
    expect(isHttpOrHttpsProtocol('file:')).toBe(false);

    const chromePage = detectWebsiteSupport('testingurl.dev', 'chrome:');
    expect(chromePage.isSupported).toBe(false);
    expect(chromePage.isHttpProtocol).toBe(false);
  });
});
