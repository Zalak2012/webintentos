import type { RuntimeConfig } from '../types';

const CHROME_EXTENSION_ORIGIN_REGEX = /^chrome-extension:\/\/([a-p]{32})$/i;

/**
 * Validates whether an HTTP Origin header is permitted to access the backend.
 * Restricts browser access to configured web origins and intended extension IDs.
 */
export function isOriginAllowed(origin: string, config: RuntimeConfig): boolean {
  const normalized = origin.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  if (config.allowedOrigins.includes(normalized)) {
    return true;
  }

  const extensionMatch = CHROME_EXTENSION_ORIGIN_REGEX.exec(normalized);
  if (extensionMatch) {
    const extensionId = extensionMatch[1].toLowerCase();
    if (config.allowedExtensionIds.length > 0) {
      return config.allowedExtensionIds.includes(extensionId);
    }
    return config.allowDevExtensionOrigins;
  }

  return false;
}

export interface CorsEvaluation {
  allowed: boolean;
  headers: Headers;
}

export function evaluateCors(request: Request, config: RuntimeConfig): CorsEvaluation {
  const headers = new Headers({
    Vary: 'Origin',
  });

  const origin = request.headers.get('Origin');
  if (!origin) {
    // Direct non-browser clients (e.g., curl, Postman, server-to-server health checks)
    return { allowed: true, headers };
  }

  if (!isOriginAllowed(origin, config)) {
    return { allowed: false, headers };
  }

  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  headers.set('Access-Control-Max-Age', '86400');

  if (request.headers.get('Access-Control-Request-Private-Network') === 'true') {
    headers.set('Access-Control-Allow-Private-Network', 'true');
  }

  return { allowed: true, headers };
}
