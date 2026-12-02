import type { SupportedDomainEntry, WebsiteDetectionResult } from '../types/extension';

/**
 * Centralized registry of websites supported by WebIntentOS.
 * Add new domains here rather than hardcoding domain checks in components.
 */
export const SUPPORTED_DOMAINS: readonly SupportedDomainEntry[] = [
  {
    domain: 'testingurl.dev',
    displayName: 'TestingURL.dev',
    includeWww: true,
  },
] as const;

/**
 * Normalizes a hostname for deterministic comparison (lowercase, trimmed, no trailing dot).
 */
export function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.+$/, '');
}

/**
 * Verifies that a URL protocol is standard web HTTP or HTTPS.
 */
export function isHttpOrHttpsProtocol(protocol: string): boolean {
  const normalized = protocol.trim().toLowerCase();
  return normalized === 'http:' || normalized === 'https:';
}

/**
 * Looks up a hostname in the centralized SUPPORTED_DOMAINS list.
 * Matches both canonical domain and www.<domain> when enabled.
 */
export function findSupportedDomainEntry(hostname: string): SupportedDomainEntry | null {
  const normalized = normalizeHostname(hostname);
  if (!normalized) {
    return null;
  }

  for (const entry of SUPPORTED_DOMAINS) {
    const canonical = normalizeHostname(entry.domain);
    if (normalized === canonical) {
      return entry;
    }
    if (entry.includeWww && normalized === `www.${canonical}`) {
      return entry;
    }
  }

  return null;
}

/**
 * Detects whether the given hostname and protocol belong to a supported website.
 * Only inspects hostname/protocol metadata; never inspects or collects page content.
 */
export function detectWebsiteSupport(
  hostname: string,
  protocol = 'https:',
): WebsiteDetectionResult {
  const normalizedHost = normalizeHostname(hostname);
  const isHttpProtocol = isHttpOrHttpsProtocol(protocol);

  if (!isHttpProtocol) {
    return {
      isSupported: false,
      isHttpProtocol: false,
      hostname: normalizedHost,
      displayName: null,
      status: 'coming_soon',
    };
  }

  const matchedEntry = findSupportedDomainEntry(normalizedHost);
  if (matchedEntry) {
    return {
      isSupported: true,
      isHttpProtocol: true,
      hostname: normalizedHost,
      displayName: matchedEntry.displayName,
      status: 'supported',
    };
  }

  return {
    isSupported: false,
    isHttpProtocol: true,
    hostname: normalizedHost,
    displayName: null,
    status: 'coming_soon',
  };
}
