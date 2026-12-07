import type { RuntimeConfig, WorkerEnv } from '../types';

const DEFAULT_SUPPORTED_DOMAINS = ['testingurl.dev', 'www.testingurl.dev'];
const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://testingurl.dev',
  'https://www.testingurl.dev',
];

export function parseCsvList(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);
}

function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

export function resolveConfig(env: WorkerEnv = {}): RuntimeConfig {
  const appEnv = env.APP_ENV?.trim() || 'development';
  const appVersion = env.APP_VERSION?.trim() || '0.4.0-phase4';

  const parsedDomains = parseCsvList(env.SUPPORTED_DOMAINS);
  const supportedDomains =
    parsedDomains.length > 0 ? parsedDomains : DEFAULT_SUPPORTED_DOMAINS;

  const parsedOrigins = parseCsvList(env.ALLOWED_ORIGINS);
  const allowedOrigins =
    parsedOrigins.length > 0 ? parsedOrigins : DEFAULT_ALLOWED_ORIGINS;

  const allowedExtensionIds = parseCsvList(env.ALLOWED_EXTENSION_IDS);
  const allowDevExtensionOrigins =
    env.ALLOW_DEV_EXTENSION_ORIGINS !== undefined
      ? env.ALLOW_DEV_EXTENSION_ORIGINS.trim().toLowerCase() === 'true'
      : appEnv === 'development';

  return {
    appEnv,
    appVersion,
    supportedDomains,
    allowedOrigins,
    allowDevExtensionOrigins,
    allowedExtensionIds,
    cacheTtlSeconds: parseBoundedInt(env.CACHE_TTL_SECONDS, 3600, 30, 86400 * 7),
    crawlMaxSitemaps: parseBoundedInt(env.CRAWL_MAX_SITEMAPS, 10, 1, 50),
    crawlMaxUrls: parseBoundedInt(env.CRAWL_MAX_URLS, 200, 1, 1000),
    crawlMaxMetadataPages: parseBoundedInt(env.CRAWL_MAX_METADATA_PAGES, 40, 1, 100),
    crawlTimeoutMs: parseBoundedInt(env.CRAWL_TIMEOUT_MS, 8000, 1000, 30000),
    workersAiModel: env.WORKERS_AI_MODEL?.trim() || '@cf/google/gemma-4-26b-a4b-it',
    aiTimeoutMs: parseBoundedInt(env.AI_TIMEOUT_MS, 15000, 1000, 45000),
    aiMaxTokens: parseBoundedInt(env.AI_MAX_TOKENS, 700, 150, 2000),
  };
}

/**
 * Resolves a supported hostname (e.g. www.testingurl.dev) to its canonical apex domain
 * when the non-www variant is also configured, preventing duplicate website rows.
 */
export function resolveCanonicalWebsiteDomain(
  hostname: string,
  supportedDomains: readonly string[],
): string {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (normalized.startsWith('www.')) {
    const apex = normalized.slice(4);
    if (supportedDomains.includes(apex)) {
      return apex;
    }
  }
  return normalized;
}
