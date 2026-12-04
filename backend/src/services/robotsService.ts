import { safeFetchWithLimits, validateCrawlUrl } from '../utils/urlSecurity';

const ROBOTS_MAX_BYTES = 128 * 1024;

export interface RobotsPolicy {
  allowAll: boolean;
  disallowPaths: string[];
  allowPaths: string[];
  sitemapUrls: string[];
  rawStatus: number | null;
}

export function parseRobotsTxt(
  content: string,
  allowedDomains: readonly string[],
  rawStatus: number | null = 200,
): RobotsPolicy {
  const disallowPaths: string[] = [];
  const allowPaths: string[] = [];
  const sitemapUrls: string[] = [];

  const lines = content.split(/\r?\n/);
  let currentGroupApplies = false;

  for (const rawLine of lines) {
    const lineWithoutComment = rawLine.replace(/#.*$/, '').trim();
    if (!lineWithoutComment) {
      continue;
    }

    const colonIndex = lineWithoutComment.indexOf(':');
    if (colonIndex === -1) {
      continue;
    }

    const directive = lineWithoutComment.slice(0, colonIndex).trim().toLowerCase();
    const value = lineWithoutComment.slice(colonIndex + 1).trim();

    if (directive === 'user-agent') {
      const agent = value.toLowerCase();
      currentGroupApplies = agent === '*' || agent.includes('webintentos');
      continue;
    }

    if (directive === 'sitemap' && value) {
      try {
        const validated = validateCrawlUrl(value, allowedDomains);
        if (!sitemapUrls.includes(validated.url)) {
          sitemapUrls.push(validated.url);
        }
      } catch {
        // Ignore external or invalid sitemap directives in robots.txt.
      }
      continue;
    }

    if (!currentGroupApplies) {
      continue;
    }

    if (directive === 'disallow' && value) {
      disallowPaths.push(value);
    } else if (directive === 'allow' && value) {
      allowPaths.push(value);
    }
  }

  const allowAll = disallowPaths.length === 0;
  return {
    allowAll,
    disallowPaths,
    allowPaths,
    sitemapUrls,
    rawStatus,
  };
}

export function isPathAllowedByRobots(path: string, policy: RobotsPolicy): boolean {
  if (policy.allowAll) {
    return true;
  }

  // Longest matching Allow vs Disallow prefix wins per standard robots.txt semantics.
  let longestAllow = -1;
  for (const allowPrefix of policy.allowPaths) {
    if (path.startsWith(allowPrefix) && allowPrefix.length > longestAllow) {
      longestAllow = allowPrefix.length;
    }
  }

  let longestDisallow = -1;
  for (const disallowPrefix of policy.disallowPaths) {
    if (path.startsWith(disallowPrefix) && disallowPrefix.length > longestDisallow) {
      longestDisallow = disallowPrefix.length;
    }
  }

  return longestAllow >= longestDisallow;
}

export async function fetchRobotsPolicy(
  domain: string,
  allowedDomains: readonly string[],
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch,
): Promise<RobotsPolicy> {
  const robotsUrl = `https://${domain}/robots.txt`;

  try {
    const result = await safeFetchWithLimits(robotsUrl, {
      allowedDomains,
      timeoutMs,
      maxBytes: ROBOTS_MAX_BYTES,
      accept: 'text/plain,*/*',
      fetchImpl,
    });

    if (result.status >= 400) {
      return {
        allowAll: true,
        disallowPaths: [],
        allowPaths: [],
        sitemapUrls: [],
        rawStatus: result.status,
      };
    }

    return parseRobotsTxt(result.bodyText, allowedDomains, result.status);
  } catch {
    return {
      allowAll: true,
      disallowPaths: [],
      allowPaths: [],
      sitemapUrls: [],
      rawStatus: null,
    };
  }
}
