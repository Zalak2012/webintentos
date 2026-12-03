import { HttpError } from './response';

const IPV4_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function isPrivateOrIpHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.includes(':') ||
    IPV4_REGEX.test(lower)
  ) {
    return true;
  }
  return false;
}

export interface ValidatedCrawlUrl {
  url: string;
  hostname: string;
  path: string;
}

/**
 * Strictly validates an external fetch target URL against SSRF and domain allowlisting.
 * Only HTTPS URLs belonging to configured supportedDomains are permitted.
 */
export function validateCrawlUrl(
  rawUrl: string,
  allowedDomains: readonly string[],
): ValidatedCrawlUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new HttpError(400, 'INVALID_URL', 'URL cannot be empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, 'MALFORMED_URL', `Malformed URL: ${trimmed}`);
  }

  if (parsed.protocol !== 'https:') {
    throw new HttpError(
      400,
      'INSECURE_URL_SCHEME',
      `Only HTTPS URLs are allowed for crawling: ${trimmed}`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new HttpError(400, 'INVALID_URL_CREDENTIALS', 'URLs with credentials are not allowed.');
  }

  if (parsed.port && parsed.port !== '443') {
    throw new HttpError(400, 'INVALID_URL_PORT', 'Non-standard ports are not allowed.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!hostname || isPrivateOrIpHostname(hostname)) {
    throw new HttpError(403, 'SSRF_BLOCKED', 'Private or IP-literal hosts are not permitted.');
  }

  const normalizedAllowlist = allowedDomains.map((d) => d.trim().toLowerCase());
  if (!normalizedAllowlist.includes(hostname)) {
    throw new HttpError(
      403,
      'EXTERNAL_DOMAIN_REJECTED',
      `External domain "${hostname}" is not in the supported domains allowlist.`,
    );
  }

  // Strip fragment; preserve exact path case and query string.
  const path = `${parsed.pathname || '/'}${parsed.search}`;
  const normalizedUrl = `https://${hostname}${path}`;

  return {
    url: normalizedUrl,
    hostname,
    path,
  };
}

export interface SafeFetchOptions {
  allowedDomains: readonly string[];
  timeoutMs: number;
  maxBytes: number;
  accept?: string;
  fetchImpl?: typeof fetch;
}

export interface SafeFetchResult {
  status: number;
  finalUrl: string;
  contentType: string;
  bodyText: string;
}

/**
 * Fetches an allowlisted HTTPS resource with timeout, byte cap, and redirect domain check.
 */
export async function safeFetchWithLimits(
  rawUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const validated = validateCrawlUrl(rawUrl, options.allowedDomains);
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const response = await fetchFn(validated.url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'WebIntentOS-Crawler/0.3 (+https://testingurl.dev/robots.txt)',
        Accept: options.accept ?? '*/*',
      },
      signal: controller.signal,
    });

    // Guard against open-redirect SSRF to an external or non-HTTPS host.
    const finalUrl = response.url || validated.url;
    validateCrawlUrl(finalUrl, options.allowedDomains);

    const contentLengthHeader = response.headers.get('Content-Length');
    if (contentLengthHeader) {
      const declaredBytes = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(declaredBytes) && declaredBytes > options.maxBytes) {
        throw new HttpError(
          413,
          'RESPONSE_TOO_LARGE',
          `Response size (${declaredBytes} bytes) exceeds limit of ${options.maxBytes} bytes.`,
        );
      }
    }

    const bodyText = await readResponseTextWithLimit(response, options.maxBytes);
    const contentType = response.headers.get('Content-Type') ?? '';

    return {
      status: response.status,
      finalUrl,
      contentType,
      bodyText,
    };
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    if (
      error instanceof Error &&
      (error.name === 'AbortError' || error.message.toLowerCase().includes('abort'))
    ) {
      throw new HttpError(504, 'UPSTREAM_TIMEOUT', `Request timed out after ${options.timeoutMs}ms.`);
    }
    throw new HttpError(
      502,
      'UPSTREAM_FETCH_FAILED',
      error instanceof Error ? error.message : 'Network request failed.',
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    const size = new TextEncoder().encode(text).byteLength;
    if (size > maxBytes) {
      throw new HttpError(
        413,
        'RESPONSE_TOO_LARGE',
        `Response exceeds limit of ${maxBytes} bytes.`,
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError(
          413,
          'RESPONSE_TOO_LARGE',
          `Response exceeds limit of ${maxBytes} bytes.`,
        );
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(merged);
}
